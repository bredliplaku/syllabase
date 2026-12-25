// Course editor: the Exams and Students tabs.
// Exams: label, type, time, hall, weight (from the Weights tab), base, sign-in, questions;
// then submissions, grading, exports and grades for EIS. Students: the class list pasted from
// EIS and the anonymous exam codes. Everything goes through the
// exam_* database functions, which check permissions themselves. Load after
// js/course-editor.js, whose helpers (sb, S, x, toast, confirmDialog, finishSectionLoad,
// GRADING_CATEGORIES, gradingEntries…) this uses.
(function () {
  'use strict';

  // In the order they come in a semester (the Type list's order), Other last.
  const EXAM_TYPES = {
    quiz: { label: 'Quiz', icon: 'fa-solid fa-question' },
    assignment: { label: 'Assignment', icon: 'fa-solid fa-book' },
    project: { label: 'Project', icon: 'fa-solid fa-diagram-project' },
    midterm_exam: { label: 'Midterm Exam', icon: 'fa-solid fa-pen-to-square', anonymous: true },
    midterm_project: { label: 'Midterm Project', icon: 'fa-solid fa-diagram-project' },
    final_exam: { label: 'Final Exam', icon: 'fa-solid fa-graduation-cap', anonymous: true },
    final_project: { label: 'Final Project', icon: 'fa-solid fa-diagram-project' },
    resit_exam: { label: 'Resit Exam', icon: 'fa-solid fa-rotate', anonymous: true },
    additional_exam: { label: 'Additional Exam', icon: 'fa-solid fa-plus', anonymous: true },
    other: { label: 'Other', icon: 'fa-solid fa-ellipsis' },
  };
  // The exam type an assessment from the Weights tab suggests, by its category.
  const TYPE_FOR_GRADING = { hw: 'assignment', project: 'project', casestudy: 'other', lab: 'other',
    quiz: 'quiz', midterm: 'midterm_exam', final: 'final_exam', other: 'other' };
  // How students sign in to an exam.
  const SIGN_INS = {
    student_id: { label: 'Student ID No.', icon: 'fa-solid fa-id-card' },
    google: { label: 'Google account', icon: 'fa-brands fa-google' },
    anonymous: { label: 'Exam Code', icon: 'fa-solid fa-user-secret' },
  };
  const signInOf = exam => (SIGN_INS[exam.sign_in] ? exam.sign_in : 'student_id');
  function signInHint(signIn) {
    if (signIn === 'google') return 'With the Google account on the class list.';
    if (signIn === 'anonymous') {
      const n = EX.data?.codes.length || 0;
      return `Anonymous, with an exam code from the Students tab (${n || 'none yet'}).`;
    }
    return 'From an hour before the start until the end, for this exam only.';
  }
  // Student ID and exam code sign-ins use the exam password; with Google it is optional.
  const needsPassword = signIn => signIn === 'student_id' || signIn === 'anonymous';
  function passwordHint(signIn) {
    if (signIn === 'student_id') return 'Typed with the student ID no.';
    if (signIn === 'anonymous') return 'Typed with the exam code.';
    return 'Asked when the exam starts.';
  }
  // What the exam page does while an exam is taken (exam_private.clean_settings has the same
  // defaults): what leaving the page (another tab or program) does, and whether only a date is
  // set. The name watermark is always on.
  const DEFAULT_SETTINGS = { watermark: true, date_only: false, leave: 'cooldown', cooldown_seconds: 15, clipboard: true };
  const settingsOf = exam => ({ ...DEFAULT_SETTINGS, ...(exam?.settings || {}) });
  // Students' file answers (Supabase Storage; supabase/exams/2-functions.sql).
  const UPLOAD_BUCKET = 'exam-uploads';
  // Question images are scaled down to this before they are saved.
  const IMAGE_MAX_SIDE = 2000;
  const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const imageIdsOf = questions => [...new Set((questions || []).flatMap(q => (Array.isArray(q.images) ? q.images : [])).filter(id => UUID.test(id)))];
  // Also the options' images: what loading and exporting the questions takes.
  const allImageIdsOf = questions => [...new Set([...imageIdsOf(questions),
    ...(questions || []).flatMap(q => (Array.isArray(q.option_images) ? q.option_images : [])).filter(id => typeof id === 'string' && UUID.test(id))])];
  // Question types as stored (and as the student page renders them), in the editor's order:
  // information, then those graded automatically, then those graded by hand.
  const QUESTION_TYPES = {
    text_only: { label: 'Information', icon: 'fa-solid fa-circle-info', hint: 'Instructions or a heading, not graded' },
    multiple_select: { label: 'Multiple choice', icon: 'fa-solid fa-list-ul', hint: 'One of several options' },
    true_false: { label: 'True or false', icon: 'fa-solid fa-circle-half-stroke', hint: 'A statement to mark True or False' },
    short_answer: { label: 'Short answer', icon: 'fa-solid fa-font', hint: 'A word or phrase, checked automatically' },
    numeric: { label: 'Numeric', icon: 'fa-solid fa-calculator', hint: 'A number, with a tolerance and a unit' },
    fill_blanks: { label: 'Fill in the blanks', icon: 'fa-solid fa-i-cursor', hint: 'Boxes in a line: a reaction, an equation, a matrix' },
    long_answer: { label: 'Long answer', icon: 'fa-solid fa-paragraph', hint: 'Written text, graded by hand' },
    code: { label: 'Code', icon: 'fa-solid fa-code', hint: 'Code in an editor, graded by hand' },
    attachment: { label: 'File upload', icon: 'fa-solid fa-paperclip', hint: 'A file, such as a drawing' },
  };
  // Fill in the blanks: the lecturer writes the line with each blank's answer in it, [[2]]H~2~ +
  // [[1]]O~2~ → [[2]]H~2~O (several right answers: [[2|two]]; empty, [[]], graded by hand). It
  // is kept as the line with empty blanks (template, which students get) and the answers apart
  // (answer: one list of accepted answers a blank, which students never get).
  const BLANK_IN_TEXT = /\[\[(.*?)\]\]/g;
  function parseBlanks(text) {
    const answers = [];
    const template = String(text || '').replace(BLANK_IN_TEXT, (m, inside) => {
      answers.push(inside.split('|').map(a => a.trim()).filter(Boolean));
      return '[[]]';
    });
    return { template, answers };
  }
  const joinBlanks = (template, answers) => {
    let i = 0;
    return String(template || '').replace(/\[\[\]\]/g, () => {
      const accepted = answers?.[i++];
      return `[[${(Array.isArray(accepted) ? accepted : []).join('|')}]]`;
    });
  };
  const blankAnswersOf = q => (Array.isArray(q?.answer) ? q.answer.map(a => (Array.isArray(a) ? a.map(String) : [String(a ?? '')].filter(Boolean))) : []);
  // A blank inside $…$ can't be a box: the maths around it is drawn as one picture.
  const blankInMath = text => /\$[^$]*\[\[[^\]]*\]\][^$]*\$/.test(String(text || ''));

  // What students may type in a short answer, a number or a blank: anything, or only these.
  const ALLOWED_CHARS = {
    '': 'Anything',
    digits: 'Digits only (0–9)',
    number: 'A number (digits, − + . , / e)',
    letters: 'Letters only',
    alnum: 'Letters and digits',
    custom: 'Only the characters I list',
    any: 'Anything',
  };
  const ALLOWS = ['short_answer', 'numeric', 'fill_blanks'];
  // The choices each type offers: a number needs no letters, a short answer no "number" (that
  // is the Numeric type). A choice saved before stays offered on its question. A Numeric
  // question's default ('') is a number: digits, minus, comma and dot, and a ×10ⁿ button on the
  // exam page for powers of ten; "any" lets anything through.
  const ALLOWED_FOR = {
    short_answer: ['', 'letters', 'alnum', 'digits', 'custom'],
    numeric: ['', 'digits', 'custom', 'any'],
    fill_blanks: ['', 'digits', 'number', 'letters', 'alnum', 'custom'],
  };
  const ALLOWED_NUMERIC = { '': 'A number (0–9 − , .)', number: 'A number, with + / e', digits: 'Whole numbers (0–9)' };
  const allowedLabel = (type, id) => (type === 'numeric' && ALLOWED_NUMERIC[id]) || ALLOWED_CHARS[id] || id;

  // What a typing setting lets through, one character at a time (as on the exam page); null:
  // anything.
  function allowedTest(type, allowed, chars = '') {
    if (allowed === 'custom') { const list = [...new Set(String(chars || ''))]; return list.length ? c => list.includes(c) : null; }
    const re = { digits: /[0-9]/, number: /[0-9.,+\-−/eE]/, letters: /[\p{L}\p{M} '’-]/u, alnum: /[\p{L}\p{M}\p{N} '’.,-]/u,
      decimal: /[0-9.,\-−×^]/ }[allowed || (type === 'numeric' ? 'decimal' : '')];
    return re ? c => re.test(c) : null;
  }

  // A number as people write it: a comma or a dot for decimals, − or -, a fraction (3/4), and a
  // power of ten as ×10^3 (also x, * or ·), 10³ or e3. null when there is none.
  function readNumber(text) {
    const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
    const s = String(text ?? '').replace(/[−–]/g, '-').replace(/\s+/g, '')
      .replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, m => `^${[...m].map(c => (c === '⁻' ? '-' : SUP.indexOf(c))).join('')}`);
    const m = s.match(/(-?(?:\d+(?:[.,]\d+)?|[.,]\d+))(?:\/(-?\d+(?:[.,]\d+)?)|e([-+]?\d+)|[×x*·]10\^\(?([-+]?\d+)\)?)?/i);
    if (!m) return null;
    const n = m[2] != null ? Number(m[1].replace(',', '.')) / Number(m[2].replace(',', '.'))
      : Number(`${m[1].replace(',', '.')}e${m[3] ?? m[4] ?? 0}`);
    return Number.isFinite(n) ? n : null;
  }
  // A part's longer explanation stays folded behind this (data-qc="help").
  const HELP_BTN = '<button type="button" class="q-help" data-qc="help" aria-expanded="false" title="How it works" aria-label="How it works"><i class="fa-regular fa-circle-question" aria-hidden="true"></i></button>';

  // Each question keeps a short id: answers, grades and files follow it when questions are
  // added, removed or moved, also while students take the exam (exam_save_questions).
  const newQuestionId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`)
    .replace(/-/g, '').slice(0, 12);
  const IMAGE_SIZES = { small: 'S', medium: 'M', large: 'L', full: 'Full width' };
  const typeLabel = type => EXAM_TYPES[type]?.label || 'Exam';
  const examTitle = exam => exam.label || typeLabel(exam.type);
  // An exam taken by each group at its own time: its sittings ({ group, starts_at, hall }, in
  // order), as exam_private.sittings. The sitting a student takes it in: their group's, the one
  // they were moved to for this exam, else the one for everyone else (others), else the first.
  const sittingsOf = exam => (Array.isArray(exam?.group_plan?.sittings) ? exam.group_plan.sittings : []);
  function studentSitting(exam, student) {
    const sittings = sittingsOf(exam);
    if (!sittings.length || !student) return '';
    const has = name => !!name && sittings.some(s => s.group === name);
    const own = exam.group_plan?.moves?.[student.id] || student.group_name || '';
    return has(own) ? own : has(exam.group_plan?.others) ? exam.group_plan.others : sittings[0].group;
  }
  // An exam for one group only (group_plan.only: its own paper, say): its students (or, by exam
  // code, that group's exam codes) take it, the others don't see it, and their gradebook and totals
  // leave it out.
  const examOnly = exam => exam?.group_plan?.only || '';
  const takesExam = (exam, student) => !examOnly(exam) || (student?.group_name || '') === examOnly(exam);
  const takesCode = (exam, code) => !examOnly(exam) || codeGroupOf(code) === examOnly(exam);
  // In turns, an exam code's sitting: its group's; without a group, the one it started in (else none yet).
  function codeSitting(exam, code, attempt) {
    const sittings = sittingsOf(exam);
    if (!sittings.length) return '';
    const has = name => !!name && sittings.some(s => s.group === name);
    const own = codeGroupOf(code);
    if (own) return has(own) ? own : has(exam.group_plan?.others) ? exam.group_plan.others : sittings[0].group;
    return attempt?.sitting || '';
  }
  // Grades and Statistics by group (one choice for both, EX.subGroup): the exam's groups are its
  // sittings' (in turns), else the course's (the students', or by exam code the exam codes'). A row's
  // group: its sitting, else the student's or the exam code's.
  const NO_GROUP_OPTION = '#none';
  function examGroupsOf(exam) {
    if (examOnly(exam)) return []; // one group's: nothing to choose
    if (sittingsOf(exam).length) return sittingsOf(exam).map(s => s.group);
    return signInOf(exam) === 'anonymous' ? codeGroups() : courseGroups();
  }
  const rowGroup = (exam, r) => (sittingsOf(exam).length ? r.sitting || '' : r.code ? codeGroupOf(r.code) : r.student?.group_name || '');
  // The group chosen, if this exam has it ('' all; NO_GROUP those without one).
  function chosenGroup(exam) {
    const g = EX.subGroup || '';
    if (g === NO_GROUP) return !sittingsOf(exam).length && examGroupsOf(exam).length ? g : '';
    return examGroupsOf(exam).includes(g) ? g : '';
  }
  function inChosenGroup(exam, r) {
    const g = chosenGroup(exam);
    return !g || (g === NO_GROUP ? !rowGroup(exam, r) : rowGroup(exam, r) === g);
  }
  const groupRows = (exam, rows = rosterOf(exam)) => rows.filter(r => inChosenGroup(exam, r));
  const chosenGroupLabel = exam => (chosenGroup(exam) === NO_GROUP ? 'No group' : chosenGroup(exam) ? groupLabel(chosenGroup(exam)) : '');
  // The choice: All, then each group (in turns with its time), and No group where some have none.
  function groupFilterHtml(exam, id) {
    const groups = examGroupsOf(exam);
    if (!groups.length) return '';
    const g = chosenGroup(exam), sittings = sittingsOf(exam);
    const sameDay = sittings.every(t => new Date(t.starts_at).toDateString() === new Date(sittings[0]?.starts_at).toDateString());
    const when = name => { const s = sittings.find(t => t.group === name); return s ? `, ${sameDay ? clock(s.starts_at) : formatShortWhen(s.starts_at)}` : ''; };
    const none = !sittings.length && (signInOf(exam) === 'anonymous' ? EX.data.codes.some(c => !codeGroupOf(c)) : EX.data.students.some(s => !s.group_name));
    return `<label class="roster-group"><span class="sr-only">Group</span><select id="${id}" data-group-filter title="Show one group">
      <option value="">${signInOf(exam) === 'anonymous' ? 'All exam codes' : 'All students'}</option>
      ${groups.map(name => `<option value="${x(name)}" ${g === name ? 'selected' : ''}>${x(groupLabel(name) + when(name))}</option>`).join('')}
      ${none ? `<option value="${NO_GROUP_OPTION}" ${g === NO_GROUP ? 'selected' : ''}>No group</option>` : ''}
    </select></label>`;
  }
  const setGroupFilter = value => { EX.subGroup = value === NO_GROUP_OPTION ? NO_GROUP : value; };
  const clock = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  // The sitting on now, if any.
  function openSittingOf(exam, now = Date.now()) {
    const minutes = Number(exam?.duration_minutes) || 0;
    return sittingsOf(exam).find(s => Date.parse(s.starts_at) <= now && now < Date.parse(s.starts_at) + minutes * 60000) || null;
  }

  // Question pools: the course keeps one pool of questions for every semester, each assigned
  // to a module (by its title). An exam draws from it with a pool item among its questions,
  // { type: 'pool', id, count, points, modules, kinds, exclude }: count questions of those
  // modules and types (all when none are chosen), leaving out those in exclude, worth points
  // each. Every student draws their own (exam_private.draw_pool). Questions that share an
  // "apart" (linked: alike, or giving each other away) never come together for one student.
  const POOL_ICON = 'fa-solid fa-layer-group';
  const isPoolItem = q => q?.type === 'pool';
  const hasPool = questions => (questions || []).some(isPoolItem);
  // A number in a field's value: x() writes nothing for 0, which left a numeric question whose
  // answer is 0 without its answer (and Save refusing it).
  const xn = v => x(v == null ? '' : String(v));
  const poolCount = item => Math.max(0, Math.min(100, Math.floor(Number(item?.count) || 0)));
  // How many questions a list stands for: a pool item counts as many as it draws.
  const questionCount = questions => (questions || []).reduce((n, q) => n + (isPoolItem(q) ? poolCount(q) : q.type === 'text_only' ? 0 : 1), 0);
  const NO_MODULE = 'No module';
  const NL = '\n';

  // The course offering on screen and what exam_course returned for it.
  // images: question images by id (data URLs), loaded per exam as needed. pool: the course's
  // question pool ({ course, questions }), modules: the Modules tab's titles, in its order.
  const EX = { course: null, isArchive: false, access: null, data: null, grading: [], view: 'list', examId: null, submissions: [], images: {},
    pool: null, modules: [], sample: 1 };
  const canManage = () => EX.access === 'manage';

  // ── Data ──
  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
        throw new Error('The exam database functions are not installed yet.');
      }
      throw new Error(error.message || 'Something went wrong. Please try again.');
    }
    return data;
  }
  const isStale = (course, isArchive, section) => S.course !== course || S.isArchive !== isArchive || S.section !== section;

  async function loadCourse(course, isArchive) {
    await retryPendingFollowUps();
    const [data, meta] = await Promise.all([
      rpc('exam_course', { p_sheet: course, p_archive: isArchive }),
      sb.from('course_rows').select('b,c,d').eq('sheet_name', course).eq('is_archive', isArchive).eq('type', 'metadata')
        .then(r => { if (r.error) throw r.error; return r.data; }),
    ]);
    if (EX.course !== course || EX.isArchive !== isArchive) Object.assign(EX, { view: EX.view === 'pool' ? 'pool' : 'list', examId: null, submissions: [], images: {}, pool: null, modules: [], sample: 1 });
    Object.assign(EX, { course, isArchive, access: data.access, data, grading: gradingEntries(meta) });
    ensureGradingDone(meta);
    return data;
  }

  // The course's question pool and the Modules tab's module titles (highest Order first, as on
  // the course page). Without the pool functions installed, there is no pool (null).
  async function fetchPool(course, isArchive) {
    const [pool, modules] = await Promise.all([
      rpc('exam_pool', { p_sheet: course, p_archive: isArchive }).catch(() => null),
      sb.from('course_rows').select('b,c,row_index').eq('sheet_name', course).eq('is_archive', isArchive).eq('type', 'module').order('row_index')
        .then(r => (r.error ? [] : r.data || []), () => []),
    ]);
    return { course, isArchive, pool, modules };
  }
  function applyPool({ course, isArchive, pool, modules }) {
    if (EX.course !== course || EX.isArchive !== isArchive) return;
    EX.pool = pool ? { course: pool.course, questions: Array.isArray(pool.questions) ? pool.questions : [], updated_at: pool.updated_at } : null;
    EX.modules = [...modules].sort((a, b) => (parseFloat(b.b) || 0) - (parseFloat(a.b) || 0))
      .map(r => String(r.c || '').replace(/<[^>]+>/g, '').trim()).filter((t, i, all) => t && all.indexOf(t) === i);
  }
  async function loadPool() {
    applyPool(await fetchPool(EX.course, EX.isArchive));
    return EX.pool;
  }

  // The pool's images, fetched once.
  async function loadPoolImages() {
    if (!EX.pool || !allImageIdsOf(EX.pool.questions).some(id => !(id in EX.images))) return;
    _imagesLoading++;
    try { Object.assign(EX.images, await rpc('exam_pool_images', { p_sheet: EX.course, p_archive: EX.isArchive })); }
    catch (error) { toast(`The pool's images did not load: ${error.message}`, 'err'); }
    finally { _imagesLoading--; }
  }

  // Modules to sort the pool by: the course's, then others its questions name (from another
  // semester), then questions without one.
  function poolModules(questions = EX.pool?.questions || []) {
    const named = questions.map(q => String(q.module || '').trim()).filter(Boolean);
    const list = [...EX.modules, ...named.filter((m, i) => named.indexOf(m) === i && !EX.modules.includes(m))];
    if (questions.some(q => !String(q.module || '').trim())) list.push('');
    return list;
  }
  const moduleLabel = m => m || NO_MODULE;

  // The pool's questions a pool item can draw (as exam_private.pool_candidates), and those its
  // modules and types allow before any are left out.
  function poolFits(item, pool = EX.pool?.questions || []) {
    const modules = item.modules || [], kinds = item.kinds || [];
    return pool.filter(q => q?.id && QUESTION_TYPES[q.type] && q.type !== 'text_only'
      && (!modules.length || modules.includes(String(q.module || '').trim())) && (!kinds.length || kinds.includes(q.type)));
  }
  const poolCandidates = item => poolFits(item).filter(q => !(item.exclude || []).includes(q.id));
  // The most a pool item can draw: one of each linked set.
  function poolMost(item) {
    const candidates = poolCandidates(item);
    return candidates.filter(q => !q.apart).length + new Set(candidates.filter(q => q.apart).map(q => q.apart)).size;
  }

  // A string's hash, for an order of draws of its own per sample student.
  function hashOf(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // What sample student n would draw for each pool item of these questions, as
  // exam_private.draw_pool does: a question once in the exam and one of a linked set at most
  // (each unlinked question, and each linked set, a "unit" for one item). The items with the
  // least room first; then, for an item still short, units move between items along an
  // augmenting path, so every item gets its count whenever the pool can give it.
  const poolRoom = item => poolMost(item) - poolCount(item);
  const unitOf = q => (q.apart ? `apart:${q.apart}` : `id:${q.id}`);
  // In turns (homes groups, the student's home): each item's units are dealt out between the
  // groups in turn, and a student takes their group's first, as exam_private.draw_pool does.
  function sampleDraws(questions, n = EX.sample, home = 0, homes = 1) {
    const items = [];
    for (const item of questions.filter(isPoolItem)) if (item.id && !items.some(i => i.id === item.id)) items.push(item);
    const salt = EX.examId || '';
    const elig = new Map(items.map(item => {
      const candidates = poolCandidates(item);
      const share = new Map();
      if (homes > 1) [...new Set(candidates.map(unitOf))].sort((a, b) => hashOf(`${salt}:${item.id}:${a}`) - hashOf(`${salt}:${item.id}:${b}`))
        .forEach((u, i) => share.set(u, i % homes));
      return [item.id, candidates.map(q => ({ u: unitOf(q), q, key: hashOf(`${n}:${item.id}:${q.id}`), away: homes > 1 && share.get(unitOf(q)) !== home ? 1 : 0 }))
        .sort((a, b) => a.away - b.away || a.key - b.key)];
    }));
    const want = new Map(items.map(item => [item.id, poolCount(item)]));
    const have = new Map(items.map(item => [item.id, 0]));
    const owner = new Map(); // unit → { i: item id, q }
    const take = (id, e) => { owner.set(e.u, { i: id, q: e.q }); have.set(id, have.get(id) + 1); };
    const byRoom = items.map((item, k) => [item, poolRoom(item), k]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([item]) => item);
    for (const item of byRoom) {
      for (const e of elig.get(item.id)) {
        if (have.get(item.id) >= want.get(item.id)) break;
        if (!owner.has(e.u)) take(item.id, e);
      }
    }
    for (const item of items) {
      while (have.get(item.id) < want.get(item.id)) {
        const queue = [item.id], seen = new Set([item.id]), parent = new Map();
        let found = null;
        while (queue.length && !found) {
          const cur = queue.shift();
          for (const e of elig.get(cur)) {
            if (!owner.has(e.u)) { found = { i: cur, u: e.u, q: e.q }; break; }
            const next = owner.get(e.u).i;
            if (seen.has(next)) continue;
            seen.add(next);
            parent.set(next, { i: cur, u: e.u, q: e.q });
            queue.push(next);
          }
        }
        if (!found) break; // the pool has no more to give
        let cur = found.i;
        owner.set(found.u, { i: cur, q: found.q });
        while (cur !== item.id) {
          const step = parent.get(cur);
          owner.set(step.u, { i: step.i, q: step.q });
          cur = step.i;
        }
        have.set(item.id, have.get(item.id) + 1);
      }
    }
    const draws = {};
    for (const item of items) draws[item.id] = elig.get(item.id).filter(e => owner.get(e.u)?.i === item.id && owner.get(e.u).q.id === e.q.id).map(e => e.q);
    return draws;
  }
  // Whether the pool can't give an item its count once the other items (and links) have theirs:
  // how many it would get, or null when it gets them all. The draw gives every student the most
  // the pool can, so one draw tells; worked out once per refresh of the questions.
  let _shortfalls = null;
  function poolShortfall(item) {
    if (!_shortfalls) {
      _shortfalls = {};
      const items = editorPoolItems();
      if (items.length) {
        const draws = sampleDraws(items, 1);
        items.forEach(it => { const got = (draws[it.id] || []).length; if (got < poolCount(it)) _shortfalls[it.id] = got; });
      }
    }
    return _shortfalls[item.id] ?? null;
  }

  // The questions with each pool item replaced by what it drew (exam_private.drawn_questions).
  function drawnQuestions(questions, draws) {
    return (questions || []).flatMap(q => (!isPoolItem(q) ? [q] : (draws[q.id] || []).map(({ module, apart, points, ...c }) =>
      ({ ...c, id: `${q.id}-${c.id}`, points: questionMaxPoints(q), pool: { item: q.id, id: c.id, module: module || '' } }))));
  }
  // The questions a submission had: with pool items, its own (exam_submissions sends them); a
  // grade-only entry then has none (graded as a whole, as on paper).
  function subQuestions(exam, sub) {
    if (!hasPool(exam?.questions)) return exam?.questions || [];
    if (!sub || sub.source === 'manual') return [];
    return Array.isArray(sub.questions) ? sub.questions : drawnQuestions(exam.questions, {});
  }

  // ── Weights tab: an assessment whose exam grades are visible is Done, and locked ──
  // Marks the Weights tab entries Done (as its own Save does), or back to not done when grades
  // are hidden again and no other exam of the entry shows them. Returns how many changed.
  async function markGradingDone(course, isArchive, keys, done = true) {
    if (!done) keys = keys.filter(k => !EX.data.exams.some(e => e.grading_key === k && e.results_published));
    if (!keys.length) return 0;
    const { data, error } = await sb.from('course_rows').select('*').eq('sheet_name', course).eq('is_archive', isArchive)
      .eq('type', 'metadata').in('b', keys);
    if (error) throw error;
    const rows = (data || []).filter(r => (String(r.d || '').trim().toLowerCase() === 'done') !== done).map(r => ({ ...r, d: done ? 'Done' : '' }));
    if (!rows.length) return 0;
    const result = await saveCourseRows(rows, []);
    if (result?.error) throw result.error;
    return rows.length;
  }

  // On loading the Exams tab: entries of exams with visible grades that are not Done yet (say,
  // marking failed earlier) are marked now. Lecturers and admins only; quietly.
  function ensureGradingDone(meta) {
    if (!canManage() || typeof canEditSection !== 'function' || !canEditSection('grading')) return;
    const done = new Set((meta || []).filter(r => String(r.d || '').trim().toLowerCase() === 'done').map(r => r.b));
    const known = new Set((meta || []).map(r => r.b));
    const keys = [...new Set(EX.data.exams.filter(e => e.results_published && e.grading_key && known.has(e.grading_key) && !done.has(e.grading_key)).map(e => e.grading_key))];
    if (keys.length) markGradingDone(EX.course, EX.isArchive, keys).catch(error => console.warn('Could not mark the Weights tab entries Done.', error));
  }

  // For the Weights tab (course-editor.js): which entries exams count as. [] without the
  // exam functions or access.
  async function examGradingLinks(course, isArchive) {
    const { data, error } = await sb.rpc('exam_grading_links', { p_sheet: course, p_archive: isArchive });
    // The connection, not the database, said no (an error without a code): the tab says so,
    // rather than open with weights unlocked that should not be.
    if (error && !error.code) throw error;
    return error || !Array.isArray(data) ? [] : data;
  }

  // Locks the Weights tab's Done (and Remove) for entries whose exam grades are visible.
  function applyGradingLocks(links) {
    for (const link of links.filter(l => l.results_published)) {
      const box = document.querySelector(`#grade-table [data-donekey="${CSS.escape(link.grading_key)}"]`);
      if (!box) continue;
      const exam = link.label || typeLabel(link.type);
      const why = `Grades of ${exam} are released to students. To change this, set that exam's Assessment to Custom.`;
      box.checked = true;
      box.disabled = true;
      box.parentElement.title = why;
      const row = box.closest('tr');
      row.classList.add('grade-locked');
      const remove = row.querySelector('.gt-del button');
      if (remove) { remove.disabled = true; remove.title = why; }
      row.querySelector('.gt-label')?.insertAdjacentHTML('beforeend', ` <i class="fa-solid fa-lock grade-lock" title="${x(why)}" aria-label="${x(why)}"></i>`);
    }
  }

  // After the Weights tab saves: exams follow entries that were renumbered or removed.
  async function followGradingKeys(course, isArchive, map) {
    if (!Object.keys(map).length) return;
    const { error } = await sb.rpc('exam_rename_grading_keys', { p_sheet: course, p_archive: isArchive, p_map: map });
    if (error && error.code !== 'PGRST202') toast(`The exams did not follow the renumbered grading entries: ${error.message}`, 'err');
  }

  // Archived courses stay on students' dashboards for their grades; their exams are closed.
  function archivedNote() {
    return EX.isArchive ? `<p class="form-hint exam-edit-warning exam-archived-note"><i class="fa-solid fa-box-archive" aria-hidden="true"></i>
      <span>Archived: students still see their grades, but can't take its exams.</span></p>` : '';
  }

  function sectionError(body, error) {
    showLoadError(body, error);
  }


  // ════════════════════════════════════════════════════════════════════════
  // Exams tab
  // ════════════════════════════════════════════════════════════════════════

  async function loadExamsSection() {
    const course = S.course, isArchive = S.isArchive;
    const body = document.getElementById('section-body');
    try {
      const [, pool] = await Promise.all([loadCourse(course, isArchive), fetchPool(course, isArchive)]);
      applyPool(pool);
    } catch (error) {
      if (!isStale(course, isArchive, 'exams')) sectionError(body, error);
      return;
    }
    if (isStale(course, isArchive, 'exams')) return;
    // Left the grading page another way (Settings, then back): its grades list.
    if (EX.view === 'grading') { _grading = null; EX.view = 'submissions'; }
    if (EX.view === 'settings') EX.view = _settings.from;
    if (EX.view === 'pool' && EX.pool && canManage()) return showPool(body);
    if (EX.view === 'questions' && examById(EX.examId) && canManage()) return showQuestions(EX.examId, body);
    if (EX.view === 'submissions' && examById(EX.examId)) await showSubmissions(EX.examId, body);
    else if (EX.view === 'stats' && examById(EX.examId) && canManage()) await showStats(EX.examId, body);
    else renderExamList(body);
    finishSectionLoad(body);
  }

  function renderExamList(body = document.getElementById('section-body')) {
    EX.view = 'list';
    const exams = EX.data.exams;
    const totalWeight = examsWeight(exams);
    const gradingTotal = EX.grading.reduce((sum, g) => sum + g.weight, 0);
    // With the pool, the bar's left is the switch to it, and the weights note goes under the bar.
    const nav = listNavHtml('list');
    const note = `<span class="exam-topbar-note"><i class="fa-solid fa-percent" aria-hidden="true"></i>
          Exams carry <strong>${fmt(totalWeight)}%</strong> of the grade${gradingTotal ? `; ${SYLLATEST ? 'Weights add' : 'the weights in Info add'} up to ${fmt(gradingTotal)}%` : ''}</span>`;
    body.innerHTML = `
      <div class="section-topbar" data-no-dirty>
        ${nav || note}
        <div class="add-bar">
          ${canManage() ? '<button class="btn-sm btn-green" type="button" data-exam-action="new"><i class="fa-solid fa-plus" style="margin-right:6px"></i>New exam</button>' : ''}
        </div>
      </div>
      ${nav ? `<div class="exam-sub-head exam-list-head" data-no-dirty>${note}</div>` : ''}
      ${archivedNote()}
      ${exams.length ? `<div class="exam-table" role="table" aria-label="Exams" data-no-dirty>
        <div class="exam-table-head" role="row">
          <span role="columnheader">Status</span><span role="columnheader">Exam</span><span role="columnheader">Date and place</span>
          <span role="columnheader">Submitted</span><span role="columnheader">Published</span><span role="columnheader">Grades released</span>
          <span role="columnheader"><span class="sr-only">Actions</span></span>
        </div>
        ${exams.map(examCardHtml).join('')}
      </div>` : `<div class="empty-content" data-no-dirty>No exams yet.${canManage() ? ' Add one with <strong>New exam</strong>.' : ''}</div>`}`;
    body.onclick = onExamsClick;
    body.onchange = onExamsChange;
    body.oninput = body.onkeydown = body.onpaste = body.ondragover = body.ondragleave = body.ondrop = null;
  }

  // One row an exam, its columns lined up with the others': where it stands (a pill), the name
  // with what it is under it, when and where, how many submitted and are left to grade, the two
  // switches that reach students, then one action for where the exam is: Questions before it
  // takes place, Grades from then on; ⋯ has the rest. A click anywhere else on the row does the
  // same as the action.
  function examCardHtml(exam) {
    const count = questionCount(exam.questions);
    const settings = settingsOf(exam);
    // What it is, short enough for one line: the type when the name does not say it already
    // (Quiz 1 is a quiz, Midterm a midterm exam; "Exam" goes without saying here), the weight, the
    // base, the questions, the sign-in.
    const type = typeLabel(exam.type);
    const about = examTitle(exam).toLowerCase().includes(type.replace(/ Exam$/, '').toLowerCase()) ? [] : [type];
    if (exam.weight != null) about.push(`${fmt(exam.weight)}%`);
    if (fmt(exam.base) !== '100') about.push(`out of ${fmt(exam.base)}`);
    about.push(count ? `${count} question${count === 1 ? '' : 's'}` : 'on paper');
    if (count && signInOf(exam) === 'anonymous') about.push('exam codes');
    const status = examStatus(exam);
    // In turns: the day, then each group's time.
    const sittings = sittingsOf(exam);
    const sameDay = sittings.every(s => new Date(s.starts_at).toDateString() === new Date(sittings[0]?.starts_at).toDateString());
    const when = sittings.length ? (sameDay ? listWhen(sittings[0].starts_at, true) : 'In turns') : exam.starts_at ? listWhen(exam.starts_at, settings.date_only) : 'No date yet';
    // Where, and who sits it when only one group does (in turns, the groups' times show beside when).
    const where = [relativeWhen(exam, status), exam.duration_minutes && `${exam.duration_minutes} min${sittings.length ? ' each' : ''}`, exam.hall,
      examOnly(exam) && `${groupLabel(examOnly(exam))} only`].filter(Boolean);
    // Each group's time as a chip: its name, then when it starts.
    const groupChips = sittings.length ? `<span class="exam-item-groups">${sittings.map(s =>
      `<span class="exam-item-group" style="${groupStyle(s.group)}" title="${x(groupLabel(s.group))}${s.hall ? `, ${x(s.hall)}` : ''}"><b>${x(s.group)}</b>${x(sameDay ? clock(s.starts_at) : formatShortWhen(s.starts_at))}</span>`).join('')}</span>` : '';
    const noPassword = canManage() && needsPassword(signInOf(exam)) && count && !['ended', 'released'].includes(status.key) && !exam.has_password;
    // Times set for groups since renamed or removed on the Students tab: their students now take it
    // with another group's time.
    const goneGroups = canManage() && !['ended', 'released'].includes(status.key) ? [...sittings.map(s => s.group), examOnly(exam)].filter(g => g && !courseGroups().includes(g)) : [];
    const anonymous = signInOf(exam) === 'anonymous';
    const expected = anonymous ? EX.data.codes.filter(c => takesCode(exam, c)).length : EX.data.students.filter(s => takesExam(exam, s)).length;
    const toGrade = exam.submission_count - exam.graded_count;
    // Before it takes place (and nothing submitted), the questions are what there is to do.
    const before = canManage() && !exam.submission_count && (!exam.starts_at || Date.parse(exam.starts_at) > Date.now());
    const menu = canManage() ? [
      { label: 'Questions', icon: 'fa-solid fa-list-check', attrs: 'data-exam-action="questions"' },
      { label: 'Grades', icon: 'fa-solid fa-marker', attrs: 'data-exam-action="submissions"' },
      { label: 'Preview as a student', icon: 'fa-solid fa-eye', attrs: 'data-exam-action="try"', disabled: !count, title: 'Another student each time' },
      { label: 'Settings', icon: 'fa-solid fa-gear', attrs: 'data-exam-action="edit"', title: 'Date, sign-in, password, leaving the page' },
      { separator: true },
      { label: 'Statistics', icon: 'fa-solid fa-chart-column', attrs: 'data-exam-action="stats"', disabled: !exam.submission_count, title: 'How the grades spread, and how each question went' },
      { label: 'Exam paper', icon: 'fa-regular fa-file-lines', attrs: 'data-exam-action="paper"', disabled: !count, title: 'Blank, or with the answers and notes (the answer key)' },
      { label: 'Duplicate', icon: 'fa-solid fa-copy', attrs: 'data-exam-action="duplicate"' },
      ...(GROUP_KINDS[examGroupKind(exam)].groups().length > 1 && !examOnly(exam) ? [{ label: 'Copy for each group', icon: 'fa-solid fa-people-group',
        attrs: 'data-exam-action="per-group"', title: 'A separate paper for each group' }] : []),
      { separator: true },
      { label: 'Delete', icon: 'fa-solid fa-trash', danger: true, attrs: 'data-exam-action="delete"' },
    ] : [];
    const action = before
      ? `<button type="button" class="row-act ${count ? 'is-edit' : 'is-add'}" data-exam-action="questions" title="${count ? 'Its questions' : 'Add its questions, or hold it on paper'}"><i class="fa-solid ${count ? 'fa-list-check' : 'fa-plus'}" aria-hidden="true"></i><span>${count ? 'Questions' : 'Add questions'}</span>${count ? `<span class="row-act-count">${count}</span>` : ''}</button>`
      : `<button type="button" class="row-act ${toGrade > 0 ? 'is-todo' : 'is-done'}" data-exam-action="submissions" title="${toGrade > 0 ? `${toGrade} to grade` : 'Submissions and grades'}"><i class="fa-solid fa-marker" aria-hidden="true"></i><span>Grades</span>${toGrade > 0 ? `<span class="row-act-count">${toGrade}</span>` : ''}</button>`;
    const flag = (name, on, label, title) => `<label class="exam-switch" title="${x(title)}"><input type="checkbox" data-flag="${name}" ${on ? 'checked' : ''} ${canManage() ? '' : 'disabled'}><span class="exam-item-flag-label">${label}</span></label>`;
    // Something to fix before students can take it: in the place of what the exam is (still in
    // the name's tooltip), so the row keeps its two lines like every other.
    const warn = noPassword ? { short: 'No password yet', long: 'No exam password yet, so students can\'t sign in.', action: 'set-password', link: 'Set it' }
      : goneGroups.length ? (examOnly(exam)
        ? { short: `${groupLabel(examOnly(exam))} is no longer a group`, long: `This exam is for ${groupLabel(examOnly(exam))}, which is no longer a group of this course: nobody can take it.`, action: 'edit', link: 'Open its settings' }
        : { short: `${listText(goneGroups.map(groupLabel))} no longer ${goneGroups.length === 1 ? 'a group' : 'groups'}`,
          long: `${listText(goneGroups.map(groupLabel))} ${goneGroups.length === 1 ? 'is' : 'are'} no longer ${goneGroups.length === 1 ? 'a group' : 'groups'} of this course: ${goneGroups.length === 1 ? 'its time has' : 'their times have'} nobody in ${goneGroups.length === 1 ? 'it' : 'them'}.`,
          action: 'edit', link: 'Check the times' }) : null;
    const whereText = where.join(', ');
    return `<article class="exam-item${exam.visible ? '' : ' is-draft'}" data-exam-id="${x(exam.id)}" data-row-action="${before ? 'questions' : 'submissions'}" role="row">
      <div class="exam-item-state" role="cell"><span class="exam-status exam-status-${status.key}">${x(status.label)}</span></div>
      <div class="exam-item-name" role="cell" title="${x(`${examTitle(exam)}\n${about.join(', ')}`)}">
        <span class="exam-item-title">${x(examTitle(exam))}</span>
        ${warn ? `<span class="exam-item-sub exam-item-warn" title="${x(warn.long)}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${x(warn.short)}</span>
          <button type="button" class="exam-link-btn" data-exam-action="${warn.action}">${warn.link}</button></span>`
          : `<span class="exam-item-sub">${x(about.join(', '))}</span>`}
      </div>
      <div class="exam-item-when" role="cell" title="${x([when, ...sittings.map(s => `${groupLabel(s.group)}: ${formatShortWhen(s.starts_at)}${s.hall ? `, ${s.hall}` : ''}`), whereText].filter(Boolean).join('\n'))}">
        <span class="exam-item-when-line"><span>${x(when)}</span>${groupChips}</span>
        ${whereText ? `<span class="exam-item-sub">${x(whereText)}</span>` : ''}</div>
      <div class="exam-item-count" role="cell" title="Submitted, of ${NUMBER.format(expected)} ${anonymous ? 'exam codes' : 'students'}">
        ${before ? '<span class="exam-muted">None yet</span>' : `<span><strong>${NUMBER.format(exam.submission_count)}</strong>${expected ? `<span class="exam-muted"> / ${NUMBER.format(expected)}</span>` : ''}</span>`}
        ${toGrade > 0 ? `<span class="exam-item-sub is-todo">${NUMBER.format(toGrade)} to grade</span>` : ''}</div>
      <div class="exam-item-flag" role="cell">${flag('visible', exam.visible, 'Published', "On students' dashboards and the course page; they can start it when it opens. Off: a draft only you see.")}</div>
      <div class="exam-item-flag" role="cell">${flag('results_published', exam.results_published, 'Grades released', 'Students see their grade and your feedback')}</div>
      <div class="exam-item-actions" role="cell">
        ${action}
        ${menu.length ? rowMenuHtml(menu, { label: 'More actions' }) : ''}
      </div>
    </article>`;
  }

  // When it is, in words, while it is close: Today, Tomorrow, In 3 days (up to two weeks ahead);
  // open, when it ends.
  function relativeWhen(exam, status) {
    const start = Date.parse(exam.starts_at);
    if (!Number.isFinite(start)) return '';
    const on = status.key === 'open' && openSittingOf(exam);
    if (on) return `${groupLabel(on.group)} until ${clock(Date.parse(on.starts_at) + exam.duration_minutes * 60000)}`;
    if (status.key === 'open' && sittingsOf(exam).length) return 'Between groups';
    if (status.key === 'open' && exam.ends_at) return `Ends at ${new Date(exam.ends_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    if (start <= Date.now()) return '';
    const day = t => { const d = new Date(t); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); };
    const days = day(start) - day(Date.now());
    return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 14 ? `In ${days} days` : '';
  }

  function chip(icon, text) { return `<span class="exam-chip"><i class="${icon}" aria-hidden="true"></i>${x(text)}</span>`; }
  function gradingLabel(key) { return EX.grading.find(g => g.key === key)?.label || ''; }

  // Worked out here rather than from is_open, so a switch flipped on the card shows at once.
  // One plain word each: Draft, Scheduled, Open, Closed (whether its grades are released has its
  // own column), Published.
  function examStatus(exam) {
    if (!exam.visible) return { key: 'draft', label: 'Draft' };
    const now = Date.now(), start = Date.parse(exam.starts_at), end = Date.parse(exam.ends_at);
    if (exam.questions?.length && start <= now && now < end) return { key: 'open', label: 'Open' };
    if (start > now) return { key: 'upcoming', label: 'Scheduled' };
    if (end <= now || (!exam.duration_minutes && start <= now)) return { key: exam.results_published ? 'released' : 'ended', label: 'Closed' };
    return { key: 'listed', label: 'Published' };
  }

  const examById = id => EX.data?.exams.find(e => e.id === id);
  // Named submissions carry the student ID, or the email for a student without one.
  const studentKey = s => s.student_no || s.email;
  const shownNo = no => (no && !no.includes('@') ? no : '');
  const subName = s => s.student_name || s.exam_code || 'Submission';

  // #section-body is shared by every tab, so these handlers check the tab is still Exams.
  async function onExamsClick(e) {
    const nav = S.section === 'exams' && e.target.closest('[data-exam-nav]');
    if (nav) return onExamNav(nav);
    if (S.section === 'exams' && EX.view === 'submissions' && e.target.matches('.row-check, #roster-check-all')) return onRosterCheck(examById(EX.examId), e.target, e);
    // Anywhere in a checkbox's cell, around the box, ticks it too.
    const checkCell = S.section === 'exams' && EX.view === 'submissions' && !e.target.closest('input') && e.target.closest('#roster-rows td.select-cell, .roster-table th.select-cell');
    const cellBox = checkCell && checkCell.querySelector('.row-check, #roster-check-all');
    if (cellBox && !cellBox.disabled) { cellBox.checked = !cellBox.checked; return onRosterCheck(examById(EX.examId), cellBox, e); }
    let btn = S.section === 'exams' && e.target.closest('[data-exam-action], [data-sub-action], [data-roster-filter], [data-bulk], [data-roster-sort], [data-stats-sort], [data-stats-pair]');
    // An exam's row, anywhere but its switches and menu: its action (Questions or Grades).
    if (!btn && S.section === 'exams' && EX.view === 'list' && !e.target.closest('label, input, button, a, .row-menu')) {
      btn = e.target.closest('.exam-item[data-row-action]')?.querySelector(`.exam-item-actions [data-exam-action="${e.target.closest('.exam-item').dataset.rowAction}"]`);
    }
    if (!btn) return;
    if ('statsSort' in btn.dataset) return sortStats(btn.dataset.statsSort);
    if ('statsPair' in btn.dataset) return showPair(examById(EX.examId), EX.statsPairs?.[Number(btn.dataset.statsPair)]);
    if (btn.dataset.subAction || btn.dataset.rosterFilter || btn.dataset.bulk || 'rosterSort' in btn.dataset) return onSubmissionsAction(btn);
    const exam = examById(btn.closest('[data-exam-id]')?.dataset.examId);
    switch (btn.dataset.examAction) {
      case 'new': return showExamSettings(null);
      case 'edit': return showExamSettings(exam);
      case 'duplicate': return showExamSettings(exam, { duplicate: true });
      case 'per-group': return openPerGroupCopies(exam);
      case 'delete': return deleteExam(exam);
      case 'submissions': return showSubmissions(exam.id);
      case 'questions': return showQuestions(exam.id);
      case 'pool': return showPool();
      case 'try': return tryAsStudent(exam, exam.questions || []);
      case 'paper': return openPaperDialog(exam);
      case 'back': return reloadExams();
      case 'stats': return showStats(exam.id);
      case 'set-password':
        showExamSettings(exam);
        return setTimeout(() => {
          const toggle = document.getElementById('exam-f-password-on');
          if (toggle && !toggle.checked) { toggle.checked = true; toggle.dispatchEvent(new Event('change')); }
          document.getElementById('exam-f-password')?.focus();
        }, 120);
    }
  }

  async function onExamsChange(e) {
    const input = S.section === 'exams' && e.target.closest('[data-flag]');
    if (!input) return;
    const exam = examById(input.closest('[data-exam-id]')?.dataset.examId);
    if (!exam) return;
    const flag = input.dataset.flag, value = input.checked;
    input.disabled = true;
    // Publishing and releasing grades reach students at once, so a stray click asks first.
    const ask = flagConfirmation(exam, flag, value);
    if (ask && !(await confirmDialog(ask.message, ask))) {
      input.checked = !value;
      input.disabled = false;
      return;
    }
    try {
      await rpc('exam_set_exam_flags', { p_id: exam.id, p_visible: flag === 'visible' ? value : null,
        p_results_published: flag === 'results_published' ? value : null });
      exam[flag] = value;
      if (flag === 'results_published' && value && exam.grading_key) {
        try { await markGradingDone(EX.course, EX.isArchive, [exam.grading_key]); }
        catch (error) { toast(`Grades are visible, but ${gradingLabel(exam.grading_key) || 'the assessment'} was not marked Done: ${error.message}`, 'err'); }
      }
      if (flag === 'results_published' && !value && exam.grading_key) {
        markGradingDone(EX.course, EX.isArchive, [exam.grading_key], false)
          .catch(error => toast(`${gradingLabel(exam.grading_key) || 'The assessment'} is still marked Done: ${error.message}`, 'err'));
      }
      // No toast: the switch and the card's status show the change (and the dialog said it).
      input.closest('.exam-item').outerHTML = examCardHtml(exam);
    } catch (error) {
      input.checked = !value;
      toast(error.message, 'err');
    } finally {
      input.disabled = false;
    }
  }

  // What turning a card's switch on (or Published off while the exam is open) does, for the
  // confirmation; null when it needs none (taking grades back is undone as easily). Worded as
  // the editor's other confirmations: a short title, the action in one word.
  function flagConfirmation(exam, flag, value) {
    const name = `"${examTitle(exam)}"`;
    if (flag === 'visible' && value) {
      return {
        title: 'Publish Exam', okLabel: 'Publish', okIcon: 'fa-eye',
        message: `${name} will be listed on students' dashboards and the course page${exam.starts_at ? `. They can start it from ${formatWhen(exam.starts_at)}` : ''}.`
          + (exam.questions?.length ? '' : '\n\nIt has no questions yet.'),
      };
    }
    if (flag === 'visible' && examStatus(exam).key === 'open') {
      return {
        title: 'Unpublish Exam', okLabel: 'Unpublish', okIcon: 'fa-eye-slash', danger: true,
        message: `${name} is open now. Once unpublished, students no longer see it.`,
      };
    }
    if (flag === 'results_published' && value) {
      const ungraded = exam.submission_count && exam.graded_count < exam.submission_count;
      const label = exam.grading_key && gradingLabel(exam.grading_key);
      return {
        title: 'Release Grades', okLabel: 'Release', okIcon: 'fa-eye',
        message: `Students will see their grades for ${name}, with their answers and your comments.`
          + (ungraded ? `\n\n${exam.graded_count} of ${exam.submission_count} submissions are graded so far.` : '')
          + (label ? `\n\n${label} will be marked Done in the weights.` : ''),
      };
    }
    return null;
  }

  async function reloadExams() {
    EX.view = 'list';
    const body = document.getElementById('section-body');
    lockHeight(body);
    await loadExamsSection();
  }
  // ── Getting around the Exams tab ──
  // Every view's bar has the way around on its left, always the same and in the same place, and
  // the view's own work on its right. The exam list and the question pool: a switch between the
  // two. An exam's views: back to all exams, the exam itself (its menu opens the same view of
  // another exam), its settings, then its three views, Questions, Grades and Statistics, each one
  // press from the others (lecturers and admins; assistants have the grades only).
  const EXAM_VIEWS = [['questions', 'Questions'], ['grades', 'Grades'], ['stats', 'Statistics']];
  const viewOf = view => (view === 'submissions' ? 'grades' : view);
  const viewTarget = view => (view === 'grades' ? 'submissions' : view);

  const ALL_EXAMS = '<button type="button" class="btn-sm btn-secondary exam-nav-back" data-exam-nav="list" title="All exams"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span class="exam-nav-label">All exams</span></button>';
  function examNavHtml(exam, view) {
    const manage = canManage();
    const shown = viewOf(view);
    const counts = { questions: questionCount(exam.questions), grades: exam.submission_count || 0 };
    const picker = rowMenuHtml(EX.data.exams.map(e => {
      const when = e.starts_at ? formatShortWhen(e.starts_at) : '';
      return { label: x(examTitle(e)), icon: 'fa-regular fa-file-lines', hint: x([examStatus(e).label, when].filter(Boolean).join(', ')),
        checked: e.id === exam.id, attrs: e.id === exam.id ? '' : `data-exam-nav="${viewTarget(manage ? shown : 'grades')}" data-nav-exam="${x(e.id)}"` };
    }), { text: x(examTitle(exam)), icon: 'fa-solid fa-file-pen', label: 'Another exam', className: 'exam-picker row-menu-start' });
    const views = manage ? `<div class="exam-views" role="tablist" aria-label="${x(examTitle(exam))}" data-view="${shown}">${EXAM_VIEWS.map(([id, label]) =>
      `<button type="button" role="tab" aria-selected="${shown === id}" ${shown === id ? 'tabindex="-1"' : `data-exam-nav="${viewTarget(id)}"`}>${label}${counts[id] ? `<span class="exam-views-count">${counts[id]}</span>` : ''}</button>`).join('')}</div>` : '';
    return `<div class="exam-nav" role="navigation" aria-label="Exams">
        ${ALL_EXAMS}
        ${picker}
        ${manage ? `<button type="button" class="btn-sm btn-secondary exam-nav-gear" data-exam-nav="${shown === 'settings' ? 'leave' : 'settings'}" aria-pressed="${shown === 'settings'}" title="Exam settings" aria-label="Exam settings"><i class="fa-solid fa-gear" aria-hidden="true"></i></button>` : ''}
        ${views}
      </div>`;
  }

  // The exam list and the question pool, on the left of their bars (lecturers with the pool).
  function listNavHtml(view) {
    if (!canManage() || !EX.pool) return '';
    const go = target => (view === target ? 'tabindex="-1"' : `data-exam-nav="${target}"`);
    return `<div class="exam-nav" role="navigation" aria-label="Exams">
        <div class="exam-views exam-views-two" role="tablist" aria-label="Exams" data-view="${view}">
          <button type="button" role="tab" aria-selected="${view === 'list'}" ${go('list')}>Exams<span class="exam-views-count">${EX.data.exams.length}</span></button>
          <button type="button" role="tab" aria-selected="${view === 'pool'}" ${go('pool')}>Question pool<span class="exam-views-count">${EX.pool.questions.length}</span></button>
        </div>
      </div>`;
  }

  // Slides the switch's pressed part to the view chosen, then goes there.
  function slideExamViews(view) {
    const views = document.querySelector('.exam-nav .exam-views');
    if (!views || views.dataset.view === view || !views.querySelector(`[data-exam-nav="${viewTarget(view)}"]`)) return Promise.resolve();
    views.dataset.view = view;
    const ids = views.classList.contains('exam-views-two') ? ['list', 'pool'] : EXAM_VIEWS.map(([id]) => id);
    views.querySelectorAll('[role="tab"]').forEach((tab, i) => tab.setAttribute('aria-selected', String(ids[i] === view)));
    return new Promise(resolve => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200));
  }

  // A press in a bar's left part: from the questions editor or the pool, after their check for
  // unsaved changes.
  async function onExamNav(btn) {
    const target = btn.dataset.examNav;
    const examId = btn.dataset.navExam || EX.examId;
    if (typeof closeRowMenus === 'function') closeRowMenus();
    if (target === 'leave') return leaveExamSettings();
    if ((inQuestionEditor() || EX.view === 'settings') && !(await confirmLeaveIfDirty())) return;
    if (target === 'settings') {
      const exam = examById(examId);
      return exam && showExamSettings(exam, { from: EX.view === 'settings' ? _settings.from : EX.view });
    }
    const body = document.getElementById('section-body');
    if (target === 'list') {
      await slideExamViews('list');
      return reloadExams();
    }
    if (target === 'pool') {
      await slideExamViews('pool');
      lockHeight(body);
      EX.view = 'list';
      return showPool();
    }
    if (examId === EX.examId) await slideExamViews(viewOf(target));
    return openExamView(target, examId);
  }

  // One of an exam's views: Questions, its grades (submissions) or Statistics.
  async function openExamView(view, examId) {
    const body = document.getElementById('section-body');
    if (!examById(examId)) return reloadExams();
    if (view === 'questions' && canManage()) return showQuestions(examId, body);
    lockHeight(body);
    await (view === 'stats' && canManage() ? showStats(examId, body) : showSubmissions(examId, body));
    finishSectionLoad(body);
  }
  const switchExamView = openExamView;

  async function deleteExam(exam) {
    if (!exam) return;
    const subs = exam.submission_count ? `\n\nIts ${exam.submission_count} submission${exam.submission_count === 1 ? '' : 's'} and grades are deleted too.` : '';
    const files = exam.file_count ? `\n\nSo are the ${exam.file_count} file${exam.file_count === 1 ? '' : 's'} students uploaded (${formatBytes(exam.file_bytes)}): download them first from its Grades page (Download).` : '';
    if (!(await confirmDialog(`Delete "${examTitle(exam)}"?${subs}${files}`, { title: 'Delete Exam', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
    try {
      // The files first: they are in Storage, which the database can't empty.
      if (exam.file_count) await removeExamFiles(exam);
      await rpc('exam_delete_exam', { p_id: exam.id });
      toast('Exam deleted', 'ok');
      reloadExams();
    } catch (error) {
      toast(error.message, 'err');
    }
  }


  // ── Overlays (the editor's own modal is too small for exams) ──
  // The ×, Escape, Back and a click outside go through js/dialogs.js, which asks before
  // losing typed changes, or leaves the asking to onClose.
  function overlay(id, { wide = true, onClose } = {}) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'modal-overlay exam-overlay';
      el.id = id;
      el.innerHTML = `<div class="modal${wide ? ' modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
        <div class="modal-head"><h3 id="${id}-title"></h3>
          <button class="btn-ghost btn-icon modal-close" type="button" data-close aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="modal-body" id="${id}-body"></div>
        <div class="modal-foot" id="${id}-foot"></div>
      </div>`;
      document.body.appendChild(el);
    }
    el._requestClose = onClose ? async () => { if (await onClose()) el.classList.remove('open'); } : null;
    return {
      el,
      title: t => { document.getElementById(`${id}-title`).textContent = t; },
      body: document.getElementById(`${id}-body`),
      foot: document.getElementById(`${id}-foot`),
      open: () => el.classList.add('open'),
      close: () => el.classList.remove('open'),
    };
  }

  // Ctrl/Cmd+S in one of these dialogs never saves the tab behind it.
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's' || document.getElementById('confirm-overlay')?.classList.contains('open')
      || !document.querySelector('.exam-overlay.open')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);


  // ── Exam settings ──
  // A page of the Exams tab, as an exam's questions and grades are, and in it the exam as a block
  // whose header is being edited, as a module's or an assignment's (js/course-editor.js headEditHtml).
  // Its changes count as the tab's (hasSectionChanges), so leaving asks the same everywhere.
  let _settings = null; // { original: the exam (null: a new one), source, from }
  // from: the view it was opened from (questions, submissions, stats), where Cancel and Save lead
  // back to; else the list.
  function showExamSettings(exam, { duplicate = false, from = 'list' } = {}) {
    if (!canManage()) return;
    const isNew = !exam || duplicate, body = document.getElementById('section-body');
    const source = exam || { type: 'quiz', base: 100, sign_in: 'student_id', shuffle_questions: true, visible: false, questions: [] };
    _settings = { original: isNew ? null : exam, source, from: isNew ? 'list' : from };
    EX.view = 'settings';
    EX.examId = isNew ? null : exam.id;
    lockHeight(body);
    body.onclick = onExamsClick;
    body.onchange = body.oninput = body.onkeydown = body.onpaste = body.ondragover = body.ondragleave = body.ondrop = null;
    body.innerHTML = `<div class="section-topbar">${isNew ? `<div class="exam-nav" role="navigation" aria-label="Exams">${ALL_EXAMS}</div>` : examNavHtml(exam, 'settings')}</div>
      <div class="item-block" id="exam-settings">
        <div class="inline-edit-panel is-head is-exam" role="group" aria-label="${x(duplicate ? `Duplicate ${examTitle(exam)}` : exam ? `${examTitle(exam)} settings` : 'New exam')}">
          ${headEditHtml({ icon: `<i class="${typeIcon(source.type)}" id="exam-f-icon" aria-hidden="true"></i>`,
            fields: [['exam-f-label', 'Title', duplicate ? `${source.label || typeLabel(source.type)} (copy)` : source.label || '']] })}
          <div class="iep-fold"><div>${examFormHtml(source, { isNew, duplicate })}</div></div>
          <div class="iep-foot">
            <button type="button" class="btn-secondary btn-sm" onclick="examLeaveSettings()">Cancel</button>
            <button type="button" class="btn-sm btn-save-section" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Save</button>
          </div>
        </div>
      </div>`;
    document.getElementById('exam-f-type').onchange = onTypeChange;
    document.getElementById('exam-f-grading').onchange = onGradingChange;
    document.getElementById('exam-f-signin').onchange = e => { e.target.dataset.touched = '1'; onSignInChange(); };
    document.getElementById('exam-f-lock').onchange = onLeaveChange;
    document.getElementById('exam-f-password-on').onchange = onPasswordToggle;
    ['exam-f-date', 'exam-f-time', 'exam-f-duration'].forEach(id => { document.getElementById(id).oninput = showExamEnd; });
    wirePasswordField();
    wireGroupFields();
    // Who would have another exam then: asked again as the times change.
    _clashExamId = isNew ? null : exam.id;
    const form = body.querySelector('.exam-form');
    form.addEventListener('input', e => { if (e.target.matches('#exam-f-date, #exam-f-time, #exam-f-duration, .ef-s-date, .ef-s-time')) checkClashesSoon(); });
    form.addEventListener('change', e => { if (e.target.matches('#exam-f-groups-on, #exam-f-others, #exam-f-only')) checkClashesSoon(); });
    checkClashes();
    onLeaveChange();
    showExamEnd();
    finishSectionLoad(body);
    const title = document.getElementById('exam-f-label');
    title.focus({ preventScroll: true });
    if (duplicate) title.select(); else title.setSelectionRange(title.value.length, title.value.length);
    bringIntoView(document.getElementById('exam-settings'));
  }
  const typeIcon = type => EXAM_TYPES[type]?.icon || 'fa-solid fa-file-pen';

  // Cancel, Escape or the gear again: back where it was opened from, after the check for changes
  // (saved by it, it has gone back already).
  async function leaveExamSettings() {
    if (!(await confirmLeaveIfDirty()) || EX.view !== 'settings') return;
    if (_settings.from !== 'list' && examById(EX.examId)) return openExamView(_settings.from, EX.examId);
    return reloadExams();
  }

  // Leaving a dialog with changes (a click outside, Escape, the ×, Back, or another
  // submission): Save runs save, which closes or moves on once it has saved; Discard goes on
  // without; Cancel stays. True when it can go on now.
  async function saveOrDiscard(message, save) {
    const choice = await confirmDialog(message, { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk', altLabel: 'Discard' });
    if (choice === true) save();
    return choice === 'alt';
  }

  // A grading page with changes not saved yet: course-editor.js asks before the page closes, and
  // keeps the sign-in while it is open.
  const examDraftOpen = () => onGradingPage() && gradingChanged();

  // The exam's settings, on the grid of every form (four fields to a line): what it counts for, when
  // and where, how students sign in, then the switches, what each does in its tooltip. Its title is
  // in the header.
  function examFormHtml(src, { isNew, duplicate }) {
    const typeOptions = Object.entries(EXAM_TYPES).map(([id, t]) => `<option value="${id}" ${src.type === id ? 'selected' : ''}>${x(t.label)}</option>`).join('');
    const gradingOptions = ['<option value="">Custom</option>', ...EX.grading.map(g =>
      `<option value="${x(g.key)}" data-weight="${g.weight}" data-cat="${x(g.cat)}" data-label="${x(g.label)}" ${src.grading_key === g.key ? 'selected' : ''}>${x(g.label)}</option>`)].join('');
    const signIn = signInOf(src);
    const settings = settingsOf(src);
    const local = toLocalInput(src.starts_at);
    const date = local.slice(0, 10), time = settings.date_only ? '' : local.slice(11, 16);
    // Once taken, the sign-in stays: the submissions belong to students, or to exam codes.
    const taken = !duplicate && (src.submission_count || 0) > 0;
    const password = duplicate ? '' : src.password || '';
    const passwordOn = isNew ? needsPassword(signIn) : !!src.has_password;
    const lock = settings.leave === 'cooldown';
    const field = (id, label, control, extra = '') => `<div class="form-group w-3">
      <label class="form-label" for="${id}">${label}</label>${control}${extra}</div>`;
    const toggle = (id, on, title, tip, extra = '') => `<label class="exam-switch" title="${x(tip)}"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>
      <span class="exam-switch-title">${title}</span>${extra}</label>`;
    const halls = [...new Set(EX.data.exams.map(e => (e.hall || '').trim()).filter(Boolean))].sort();
    return `
      <div class="exam-form">
        <div class="iep-grid">
          ${field('exam-f-grading', 'Assessment', `<select id="exam-f-grading">${gradingOptions}</select>`,
            EX.grading.length ? '' : `<p class="form-hint">Add weights in ${WEIGHTS_PLACE} to choose one here.</p>`)}
          ${field('exam-f-weight', 'Weight (%)', `<input type="number" id="exam-f-weight" autocomplete="off" min="0" max="100" step="0.1" value="${x(src.weight ?? '')}">`)}
          ${field('exam-f-type', 'Type', `<select id="exam-f-type">${typeOptions}</select>`)}
          ${field('exam-f-base', 'Base', `<input type="number" id="exam-f-base" autocomplete="off" min="1" step="1" value="${x(src.base ?? 100)}">`)}
        </div>
        <div class="iep-grid">
          ${field('exam-f-date', 'Date', `<input type="date" id="exam-f-date" autocomplete="off" value="${x(date)}">`)}
          ${field('exam-f-time', 'Time', `<input type="time" id="exam-f-time" autocomplete="off" value="${x(time)}">`)}
          ${field('exam-f-duration', 'Duration (min)', `<input type="number" id="exam-f-duration" autocomplete="off" min="1" step="1" value="${x(src.duration_minutes ?? '')}">`,
            '<p class="form-hint" id="exam-f-ends" aria-live="polite"></p>')}
          ${field('exam-f-hall', 'Hall', `<input type="text" id="exam-f-hall" value="${x(src.hall || '')}" list="exam-f-halls" autocomplete="off">
            <datalist id="exam-f-halls">${halls.map(h => `<option value="${x(h)}">`).join('')}</datalist>`)}
          <div class="ef-groups-slot" id="exam-f-groups-slot">${groupFieldsHtml(src, signIn)}</div>
          <div class="form-group ef-clashes" id="exam-f-clashes" role="status" aria-live="polite" hidden></div>
        </div>
        <div class="iep-grid">
          ${field('exam-f-signin', 'Sign-in', `<select id="exam-f-signin" ${taken ? 'disabled' : ''}>${Object.entries(SIGN_INS).map(([id, s]) => `<option value="${id}" ${signIn === id ? 'selected' : ''}>${x(s.label)}</option>`).join('')}</select>`)}
          <div class="form-group w-9 exam-password">
            <label class="exam-switch exam-switch-label"><input type="checkbox" id="exam-f-password-on" ${passwordOn ? 'checked' : ''}><span class="form-label">Password</span></label>
            <div class="exam-password-row" ${passwordOn ? '' : 'hidden'}>
              <span class="exam-password-field">
                <input type="text" id="exam-f-password" class="secret-field" value="${x(password)}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other" aria-label="Exam password"
                  placeholder="${!duplicate && src.has_password && !password ? 'Saved' : ''}">
                <button type="button" class="exam-password-peek" id="exam-f-password-peek" title="Show" aria-label="Show the password" aria-pressed="false"><i class="fa-regular fa-eye"></i></button>
              </span>
              <button type="button" class="btn-sm btn-secondary" id="exam-f-password-new" title="A new password, easy to read out"><i class="fa-solid fa-dice"></i>Generate</button>
              <button type="button" class="btn-sm btn-secondary" id="exam-f-password-copy" title="Copy" aria-label="Copy the password" ${password ? '' : 'disabled'}><i class="fa-regular fa-copy"></i></button>
              <span class="form-hint" id="exam-f-password-hint" ${passwordOn ? '' : 'hidden'}>${x(passwordHint(signIn))}</span>
            </div>
          </div>
          <p class="form-group form-hint" id="exam-f-signin-hint">${taken ? '<i class="fa-solid fa-lock" aria-hidden="true"></i> Sign-in fixed: students have taken this exam.' : x(signInHint(signIn))}</p>
        </div>
        <div class="ef-switches">
          ${toggle('exam-f-shuffle', src.shuffle_questions !== false, 'Shuffle questions', 'Each student gets their own order')}
          ${toggle('exam-f-lock', lock, 'Lock on leaving', 'Taken in full screen (not with file questions); back after leaving the page, the exam stays locked for these seconds each time. Leaving is always recorded.',
            `<span class="ef-lock-seconds" data-cooldown><input type="number" id="exam-f-cooldown" class="exam-inline-number" autocomplete="off" min="5" max="300" step="1" value="${x(settings.cooldown_seconds)}" aria-label="Seconds"> s</span>
            <span class="ef-lock-seconds" data-no-cooldown>recorded only</span>`)}
          ${toggle('exam-f-clipboard', settings.clipboard !== false, 'Clipboard check', 'Chrome and Edge: students allow it before they start. Text brought in from outside is recorded and removed.')}
          ${toggle('exam-f-visible', !duplicate && src.visible, 'Published','On students\' dashboards and the course page; they can start it when it opens')}
          ${toggle('exam-f-published', !duplicate && src.results_published, 'Grades released','Students see their grade and your feedback')}
        </div>
      </div>`;
  }

  // The password, hidden until the eye shows it; Generate makes one easy to read out, and Copy
  // takes it for the board or an email.
  const PASSWORD_LETTERS = 'abcdefghjkmnpqrstuvwxyz', PASSWORD_DIGITS = '23456789';
  function newExamPassword() {
    const pick = (set, n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), v => set[v % set.length]).join('');
    return pick(PASSWORD_LETTERS, 4) + pick(PASSWORD_DIGITS, 3);
  }
  function wirePasswordField() {
    const input = document.getElementById('exam-f-password');
    const copy = document.getElementById('exam-f-password-copy');
    const peek = document.getElementById('exam-f-password-peek');
    // A text field masked by CSS, not a password field: password managers leave it alone.
    const show = shown => {
      input.classList.toggle('is-shown', shown);
      peek.setAttribute('aria-pressed', String(shown));
      peek.title = shown ? 'Hide' : 'Show';
      peek.innerHTML = `<i class="fa-regular ${shown ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
    };
    peek.onclick = () => show(!input.classList.contains('is-shown'));
    const sync = () => { copy.disabled = !input.value.trim(); };
    input.addEventListener('input', sync);
    document.getElementById('exam-f-password-new').onclick = () => {
      input.value = newExamPassword();
      show(true);
      sync();
      input.focus();
      input.select();
    };
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(input.value.trim());
        toast('Password copied', 'ok');
      } catch {
        input.select();
        toast('Press Ctrl+C to copy it');
      }
    };
  }

  // ── Groups (the course's, on the Students tab) ──
  // The students' groups, or for an exam by exam code the exam codes' (the same names). Taken by:
  // everyone, or one group only (its own paper). For everyone: a switch for groups at different
  // times, then a row per group: its date, time and hall (the duration is the exam's), when it
  // ends and how many it has; where those without a group sit; and (students only) students
  // moved to another group for this exam only (also from the Grades page's ⋯). The exam's own
  // date and time give way to the rows.
  let _groupSrc = null;        // The exam the form opened with, for drawing its groups again
  function groupFieldsHtml(src, signIn = signInOf(src)) {
    _groupSrc = src;
    const kind = signIn === 'anonymous' ? 'codes' : 'students', K = GROUP_KINDS[kind];
    const plan = src.group_plan || {};
    const saved = sittingsOf(src);
    const own = K.groups();
    const groups = [...own, ...saved.map(s => s.group).filter(g => !own.includes(g))];
    if (!groups.length && !plan.only) return '';
    const only = plan.only || '';
    const on = saved.length > 0 && !only;
    const takers = [...own, ...(only && !own.includes(only) ? [only] : [])];
    const takenBy = `<div class="form-group w-3 ef-taken-by">
        <label class="form-label" for="exam-f-only">Taken by</label>
        <select id="exam-f-only">
          <option value="">${K.everyone}</option>
          ${takers.map(g => `<option value="${x(g)}" ${only === g ? 'selected' : ''}>${x(groupLabel(g))} only${own.includes(g) ? ` (${countOfKind(kind, K.size(g))})` : ', no longer a group'}</option>`).join('')}
        </select>
      </div>`;
    const row = g => {
      const s = saved.find(t => t.group === g);
      const local = s ? toLocalInput(s.starts_at) : '';
      const n = K.size(g);
      return `<tr data-sitting="${x(g)}" data-students="${n}">
        <th scope="row"><span class="ef-s-group">${groupDot(g)}${x(g)}</span></th>
        <td><input type="date" class="ef-s-date" value="${x(local.slice(0, 10))}" aria-label="Date, ${x(groupLabel(g))}" autocomplete="off"></td>
        <td><input type="time" class="ef-s-time" value="${x(local.slice(11, 16))}" aria-label="Time, ${x(groupLabel(g))}" autocomplete="off"></td>
        <td class="ef-s-end"></td>
        <td><input type="text" class="ef-s-hall" value="${x(s?.hall || '')}" list="exam-f-halls" aria-label="Hall, ${x(groupLabel(g))}" autocomplete="off"></td>
        <td class="ef-s-n">${n ? countOfKind(kind, n) : own.includes(g) ? '<span class="exam-muted">Nobody</span>'
          : '<span class="ef-s-gone" title="No longer a group: clear its date to drop it">No longer a group</span>'}</td></tr>`;
    };
    const none = K.size(NO_GROUP);
    // Those without a group, and students moved, go only to groups that still exist.
    const live = own.length ? own : groups;
    const moves = plan.moves && typeof plan.moves === 'object' ? plan.moves : {};
    const people = [...EX.data.students].sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email, undefined, { sensitivity: 'base' }));
    return `<div class="ef-groups" id="exam-f-groups-block" data-kind="${kind}">
      ${takenBy}
      <label class="exam-switch form-group w-3" id="exam-f-groups-switch" ${only ? 'hidden' : ''} title="Each group at its own time">
        <input type="checkbox" id="exam-f-groups-on" ${on ? 'checked' : ''}><span class="exam-switch-title">Groups at different times</span></label>
      <p class="form-group w-9 form-hint" id="exam-f-only-hint" hidden></p>
      <div class="form-group ef-sittings" id="exam-f-sittings" ${on ? '' : 'hidden'}>
        <div class="data-table-container"><table class="data-table ef-sittings-table">
          <thead><tr><th>Group</th><th>Date</th><th>Time</th><th>Ends</th><th>Hall <span class="label-note">if not the exam's</span></th><th>${kind === 'codes' ? 'Exam Codes' : 'Students'}</th></tr></thead>
          <tbody>${groups.map(row).join('')}</tbody></table></div>
        ${none || plan.others ? `<label class="ef-others">${kind === 'codes' ? 'Exam Codes' : 'Students'} without a group (${NUMBER.format(none)}) take it with
          <select id="exam-f-others">${live.map(g => `<option value="${x(g)}" ${(plan.others || saved[0]?.group || live[0]) === g ? 'selected' : ''}>${x(groupLabel(g))}</option>`).join('')}</select></label>` : ''}
        ${kind === 'students' ? `<div class="ef-moves">
          <p class="ef-moves-head">Moved to another group for this exam only <span class="label-note">their own group stays for the others</span></p>
          <ul class="ef-move-list" id="exam-f-move-list"></ul>
          <div class="ef-move-add">
            <select id="exam-f-move-who" aria-label="Student to move"><option value="">Choose a student…</option>${people.map(s => `<option value="${x(s.id)}">${x(s.full_name || s.email)}${s.group_name ? ` (${x(groupLabel(s.group_name))})` : ''}</option>`).join('')}</select>
            <span class="ef-move-to-label">to</span>
            <select id="exam-f-move-to" aria-label="Move them to">${live.map(g => `<option value="${x(g)}">${x(groupLabel(g))}</option>`).join('')}</select>
            <button type="button" class="btn-sm btn-secondary" id="exam-f-move-add"><i class="fa-solid fa-right-left"></i> Move</button>
          </div>
        </div>` : ''}
        <input type="hidden" id="exam-f-moves" value="${x(JSON.stringify(kind === 'students' ? moves : {}))}">
        ${hasPool(src.questions) ? '<p class="form-hint"><i class="fa-solid fa-layer-group" aria-hidden="true"></i> From the pool: each group draws its own share, so groups get different questions.</p>' : ''}
      </div>
    </div>`;
  }

  // The sign-in changed (students or exam codes): the groups again, of the other kind, keeping
  // the times typed for groups of the same name.
  function redrawGroupFields() {
    const slot = document.getElementById('exam-f-groups-slot');
    if (!slot || !_groupSrc) return;
    const signIn = document.getElementById('exam-f-signin').value;
    const kind = signIn === 'anonymous' ? 'codes' : 'students';
    if (document.getElementById('exam-f-groups-block')?.dataset.kind === kind) return;
    const sittings = [];
    document.querySelectorAll('#exam-f-sittings tr[data-sitting]').forEach(row => {
      const date = row.querySelector('.ef-s-date').value, time = row.querySelector('.ef-s-time').value;
      const at = date && time ? new Date(`${date}T${time}`) : null;
      if (at && !isNaN(at)) sittings.push({ group: row.dataset.sitting, starts_at: at.toISOString(), hall: row.querySelector('.ef-s-hall').value.trim() });
    });
    const block = document.getElementById('exam-f-groups-block');
    const on = block ? document.getElementById('exam-f-groups-on').checked : !!sittingsOf(_groupSrc).length;
    const plan = block ? { sittings: on ? sittings : [], others: document.getElementById('exam-f-others')?.value || null } : { ...(_groupSrc.group_plan || {}) };
    delete plan.only; // a group of the other kind: chosen again
    if (block) ['exam-f-date', 'exam-f-time'].forEach(id => { document.getElementById(id).closest('.form-group').hidden = false; });
    slot.innerHTML = groupFieldsHtml({ ..._groupSrc, group_plan: plan }, signIn);
    wireGroupFields();
    showExamEnd();
  }

  // Each row's end, the moves' list, the switch, Move and its ×.
  function wireGroupFields() {
    const block = document.getElementById('exam-f-groups-block');
    if (!block) return;
    const toggle = document.getElementById('exam-f-groups-on');
    const onlySelect = document.getElementById('exam-f-only');
    const apply = () => {
      // One group only: it sits at the exam's own time, so no times per group.
      const only = onlySelect?.value || '';
      document.getElementById('exam-f-groups-switch').hidden = !!only;
      const on = toggle.checked && !only;
      document.getElementById('exam-f-sittings').hidden = !on;
      // The exam's own date and time give way to the groups'.
      ['exam-f-date', 'exam-f-time'].forEach(id => { document.getElementById(id).closest('.form-group').hidden = on; });
      if (on) fillSittings();
      showExamEnd();
    };
    toggle.onchange = apply;
    if (onlySelect) onlySelect.onchange = () => { apply(); syncTakenBy(); };
    block.addEventListener('input', e => { if (e.target.matches('.ef-s-date, .ef-s-time')) showExamEnd(); });
    const movesInput = document.getElementById('exam-f-moves');
    const readMoves = () => { try { return JSON.parse(movesInput.value || '{}') || {}; } catch { return {}; } };
    const list = document.getElementById('exam-f-move-list');
    const renderMoves = () => {
      if (!list) return; // exam codes: no moves
      const moves = readMoves();
      const ids = Object.keys(moves).filter(id => EX.data.students.some(s => s.id === id));
      list.innerHTML = ids.length ? ids.map(id => {
        const s = EX.data.students.find(t => t.id === id);
        return `<li data-move="${x(id)}"><span class="ef-move-who">${x(s.full_name || s.email)}</span>
          <span class="exam-muted">${s.group_name ? x(groupLabel(s.group_name)) : 'No group'}</span><i class="fa-solid fa-arrow-right" aria-hidden="true"></i><strong>${groupDot(moves[id])}${x(groupLabel(moves[id]))}</strong>
          <button type="button" class="qcard-btn" data-move-remove title="Back to their own group" aria-label="Back to their own group"><i class="fa-solid fa-xmark"></i></button></li>`;
      }).join('') : '<li class="exam-muted">Nobody.</li>';
    };
    const setMoves = moves => { movesInput.value = JSON.stringify(moves); renderMoves(); checkClashesSoon(); };
    const add = document.getElementById('exam-f-move-add');
    if (add) add.onclick = () => {
      const who = document.getElementById('exam-f-move-who'), to = document.getElementById('exam-f-move-to').value;
      const student = EX.data.students.find(s => s.id === who.value);
      if (!student) { who.focus(); return toast('Choose the student to move', 'err'); }
      const moves = readMoves();
      if (student.group_name === to) delete moves[student.id]; else moves[student.id] = to;
      setMoves(moves);
      who.value = '';
    };
    if (list) list.onclick = e => {
      const li = e.target.closest('[data-move-remove]')?.closest('[data-move]');
      if (!li) return;
      const moves = readMoves();
      delete moves[li.dataset.move];
      setMoves(moves);
    };
    renderMoves();
    apply();
    syncTakenBy();
  }

  // Taken by: what it means.
  function syncTakenBy() {
    const select = document.getElementById('exam-f-only');
    if (!select) return;
    const codes = document.getElementById('exam-f-signin')?.value === 'anonymous';
    const only = select.value;
    const hint = document.getElementById('exam-f-only-hint');
    hint.hidden = !only || codes;
    hint.textContent = only ? "The others don't see it, and it doesn't count for them." : '';
  }

  // ── A copy for each group ──
  // Each group its own paper of an exam, taken by that group only: the same questions, settings,
  // Weights entry and password, as a draft to change (other questions, its own time). Not taken
  // yet, the exam itself becomes the first group's; taken already, it stays as it is (for
  // everyone) and each group chosen gets a copy.
  function examPayload(exam, changes = {}) {
    return {
      id: exam.id || null, label: exam.label || '', type: exam.type, starts_at: exam.starts_at || null,
      duration_minutes: exam.duration_minutes ?? null, hall: exam.hall || '', grading_key: exam.grading_key || '',
      weight: exam.weight ?? null, base: exam.base ?? 100, sign_in: signInOf(exam), shuffle_questions: exam.shuffle_questions !== false,
      settings: settingsOf(exam), visible: !!exam.visible, results_published: !!exam.results_published, group_plan: exam.group_plan || {},
      ...changes,
    };
  }

  function openPerGroupCopies(exam) {
    if (!exam || !requirePermission(canManage())) return;
    const kind = examGroupKind(exam), K = GROUP_KINDS[kind];
    const groups = K.groups();
    if (groups.length < 2) return toast(kind === 'codes' ? 'Put the exam codes in groups first: Students tab, Exam Codes, Groups' : 'Split the class into groups first: Students tab, Groups', 'err');
    const taken = (exam.submission_count || 0) > 0;
    const base = exam.label || typeLabel(exam.type);
    const nameFor = g => `${base} (${groupLabel(g)})`;
    const ov = overlay('per-group', { wide: false });
    ov.title('A copy for each group');
    ov.body.innerHTML = `<p>A separate paper of <strong>${x(base)}</strong> for each group, taken by that group only. Each starts as a draft with the same questions and settings: change its questions and time.</p>
      <div class="per-group-list" data-no-dirty>${groups.map(g => `<label class="per-group-item">
          <input type="checkbox" value="${x(g)}" checked>
          <span class="per-group-name"><strong>${groupDot(g)}${x(groupLabel(g))}</strong><span class="exam-muted">${countOfKind(kind, K.size(g))}</span></span>
          <span class="per-group-paper" data-paper-of="${x(g)}"></span></label>`).join('')}</div>
      <p class="form-hint" id="per-group-note"></p>`;
    ov.foot.innerHTML = '<button class="btn-sm btn-green" type="button" id="per-group-go"><i class="fa-solid fa-people-group" style="margin-right:5px"></i><span></span></button>';
    const chosen = () => [...ov.body.querySelectorAll('.per-group-item input:checked')].map(i => i.value);
    const update = () => {
      const list = chosen();
      // Not taken yet: the exam itself becomes the first chosen group's.
      const keep = taken ? null : list[0];
      ov.body.querySelectorAll('[data-paper-of]').forEach(el => {
        const g = el.dataset.paperOf, on = list.includes(g);
        el.textContent = !on ? 'No paper' : g === keep ? `${nameFor(g)}, this exam` : `${nameFor(g)}, new draft`;
        el.classList.toggle('is-off', !on);
      });
      const unchosen = groups.filter(g => !list.includes(g));
      document.getElementById('per-group-note').textContent = !list.length ? 'Choose at least one group.'
        : `${taken ? `Students have taken ${base} already, so it stays as it is, for everyone. ` : `${base} becomes ${groupLabel(keep)}'s. `}`
          + `${unchosen.length ? `${listText(unchosen.map(groupLabel))} ${unchosen.length === 1 ? 'gets' : 'get'} no paper of it. ` : ''}`
          + `${exam.has_password && !exam.password ? 'The copies have no password yet: set one in each.' : 'The copies keep its password.'}`;
      const copies = list.filter(g => g !== keep).length;
      const btn = document.getElementById('per-group-go');
      btn.disabled = !list.length;
      btn.querySelector('span').textContent = copies ? `Make ${copies} cop${copies === 1 ? 'y' : 'ies'}` : list.length ? `For ${groupLabel(list[0])} only` : 'Make copies';
    };
    ov.body.onchange = update;
    document.getElementById('per-group-go').onclick = async () => {
      const list = chosen();
      if (!list.length) return;
      const keep = taken ? null : list[0];
      const btn = document.getElementById('per-group-go');
      btn.disabled = true;
      let made = 0;
      try {
        if (keep) {
          await rpc('exam_save_exam', { p_sheet: EX.course, p_archive: EX.isArchive, p_password: null,
            p_exam: examPayload(exam, { label: nameFor(keep), group_plan: { only: keep } }) });
        }
        for (const g of list.filter(g => g !== keep)) {
          await rpc('exam_save_exam', { p_sheet: EX.course, p_archive: EX.isArchive, p_password: exam.password || null,
            p_exam: examPayload(exam, { id: null, label: nameFor(g), group_plan: { only: g }, questions: exam.questions || [], visible: false, results_published: false }) });
          made++;
        }
      } catch (error) {
        toast(`${made ? `${made} made, then stopped: ` : 'Not made: '}${error.message}`, 'err');
        btn.disabled = false;
        if (made) await reloadExams();
        return;
      }
      ov.close();
      toast(`${made ? `${made} ${made === 1 ? 'copy' : 'copies'} made as drafts: change their questions and time, then publish each` : `${nameFor(keep)} is for that group only now`}`, 'ok');
      await reloadExams();
    };
    update();
    ov.open();
  }

  // ── Other exams at the same time ──
  // Groups are each course's own, so a student can be in Group A here and Group B in another
  // course, at times that overlap. As the date, time, duration or the groups' times change, the
  // form asks the server (exam_time_clashes) who would have two published exams at once: of this
  // course or another (named where you teach it too). Without that function yet, nothing shows.
  let _clashTimer = 0, _clashSeq = 0, _clashExamId = null;
  function formTiming() {
    const val = id => document.getElementById(id)?.value || '';
    const sittings = [];
    if (groupsOnInForm()) {
      document.querySelectorAll('#exam-f-sittings tr[data-sitting]').forEach(row => {
        const d = row.querySelector('.ef-s-date').value, t = row.querySelector('.ef-s-time').value;
        const at = d && t ? new Date(`${d}T${t}`) : null;
        if (at && !isNaN(at)) sittings.push({ group: row.dataset.sitting, starts_at: at.toISOString() });
      });
    }
    let moves = {};
    try { moves = JSON.parse(val('exam-f-moves') || '{}') || {}; } catch { }
    const starts = groupsOnInForm() ? (sittings.length ? new Date(Math.min(...sittings.map(s => Date.parse(s.starts_at)))) : null)
      : val('exam-f-date') && val('exam-f-time') ? new Date(`${val('exam-f-date')}T${val('exam-f-time')}`) : null;
    return { minutes: parseInt(val('exam-f-duration'), 10) || 0, starts: starts && !isNaN(starts) ? starts.toISOString() : null,
      plan: { sittings, others: val('exam-f-others') || null, moves, only: val('exam-f-only') || null } };
  }
  function checkClashesSoon() { clearTimeout(_clashTimer); _clashTimer = setTimeout(checkClashes, 450); }
  async function checkClashes() {
    const box = document.getElementById('exam-f-clashes');
    if (!box) return;
    const seq = ++_clashSeq;
    const { minutes, starts, plan } = formTiming();
    let list = [];
    if (minutes && starts && EX.data.students.length) {
      try {
        list = await rpc('exam_time_clashes', { p_sheet: EX.course, p_archive: EX.isArchive, p_exam_id: _clashExamId,
          p_starts_at: starts, p_duration: minutes, p_plan: plan });
      } catch { list = []; }
    }
    if (seq !== _clashSeq || !box.isConnected) return;
    box.hidden = !list?.length;
    if (!list?.length) { box.innerHTML = ''; return; }
    const exams = new Map();
    list.forEach(c => { if (!exams.has(c.other_exam)) exams.set(c.other_exam, { ...c, people: [] }); exams.get(c.other_exam).people.push(c); });
    const students = new Set(list.map(c => c.student)).size;
    const examName = e => (e.same_course ? `${e.exam || typeLabel(e.type)}, this course` : e.course ? `${e.course} ${e.exam || typeLabel(e.type)}` : 'An exam of another course');
    const when = e => `${formatShortWhen(e.other_starts_at)} to ${clock(e.other_ends_at)}`;
    const person = c => `${c.name || 'A student'}${c.group ? ` (${groupLabel(c.group)})` : ''}`;
    const MAX = 8;
    box.innerHTML = `<p class="ef-clashes-head"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        ${NUMBER.format(students)} student${students === 1 ? '' : 's'} would have another exam at the same time</p>
      <ul class="ef-clash-list">${[...exams.values()].map(e => `<li><strong>${x(examName(e))}</strong> <span class="exam-muted">${x(when(e))}</span>
        <span class="ef-clash-who">${x(e.people.slice(0, MAX).map(person).join(', '))}${e.people.length > MAX ? x(`, and ${e.people.length - MAX} more`) : ''}</span></li>`).join('')}</ul>
      <p class="form-hint">${document.getElementById('exam-f-groups-block') ? 'Choose another time, or move them to another group (above).' : 'Choose another time, or use groups (Students tab).'} You can still save.</p>`;
  }

  // Rows without a time: from the exam's own, each group after the one before.
  function fillSittings() {
    const date = document.getElementById('exam-f-date').value, time = document.getElementById('exam-f-time').value;
    const minutes = parseInt(document.getElementById('exam-f-duration').value, 10) || 0;
    let next = date && time ? new Date(`${date}T${time}`) : null;
    document.querySelectorAll('#exam-f-sittings tr[data-sitting]').forEach(row => {
      const d = row.querySelector('.ef-s-date'), t = row.querySelector('.ef-s-time');
      if (d.value && t.value) { next = new Date(`${d.value}T${t.value}`); }
      else if (next && !isNaN(next)) {
        const local = toLocalInput(next.toISOString());
        d.value = local.slice(0, 10);
        t.value = local.slice(11, 16);
      }
      if (next && !isNaN(next)) next = new Date(next.getTime() + minutes * 60000);
    });
  }
  const groupsOnInForm = () => !!document.getElementById('exam-f-groups-on')?.checked && !document.getElementById('exam-f-only')?.value;

  // Under the duration: when the exam ends (the day too when it is another), so a typo shows.
  // In turns: each group's end, in its row.
  function showExamEnd() {
    const date = document.getElementById('exam-f-date').value, time = document.getElementById('exam-f-time').value;
    const minutes = parseInt(document.getElementById('exam-f-duration').value, 10);
    document.querySelectorAll('#exam-f-sittings tr[data-sitting]').forEach(row => {
      const d = row.querySelector('.ef-s-date').value, t = row.querySelector('.ef-s-time').value;
      const at = d && t ? new Date(`${d}T${t}`) : null;
      row.querySelector('.ef-s-end').textContent = at && !isNaN(at) && minutes > 0 ? clock(at.getTime() + minutes * 60000) : '';
    });
    if (groupsOnInForm()) { document.getElementById('exam-f-ends').textContent = minutes > 0 ? 'For each group' : ''; return; }
    const starts = date && time ? new Date(`${date}T${time}`) : null;
    const ends = starts && !isNaN(starts) && minutes > 0 ? new Date(starts.getTime() + minutes * 60000) : null;
    document.getElementById('exam-f-ends').textContent = !ends ? '' : `Ends ${ends.toDateString() === starts.toDateString()
      ? ends.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : formatShortWhen(ends.toISOString())}`;
  }

  // The countdown's seconds only with the lock.
  function onLeaveChange() {
    const lock = document.getElementById('exam-f-lock').checked;
    document.querySelectorAll('#exam-settings [data-cooldown]').forEach(el => { el.hidden = !lock; });
    document.querySelectorAll('#exam-settings [data-no-cooldown]').forEach(el => { el.hidden = lock; });
  }

  // The password field, Generate and Copy only with the password on.
  function onPasswordToggle() {
    const on = document.getElementById('exam-f-password-on').checked;
    document.querySelector('#exam-settings .exam-password-row').hidden = !on;
    document.getElementById('exam-f-password-hint').hidden = !on;
    if (on && !document.getElementById('exam-f-password').value) document.getElementById('exam-f-password').focus();
  }

  // Until chosen by hand, the type suggests the sign-in: exam codes for midterm, final, resit and
  // additional exams, the student ID otherwise.
  function onTypeChange() {
    const type = document.getElementById('exam-f-type').value;
    document.getElementById('exam-f-icon').outerHTML = `<i class="${typeIcon(type)}" id="exam-f-icon" aria-hidden="true"></i>`;
    const signin = document.getElementById('exam-f-signin');
    if (!signin.dataset.touched) { signin.value = EXAM_TYPES[type]?.anonymous ? 'anonymous' : 'student_id'; onSignInChange(); }
  }

  function onSignInChange() {
    redrawGroupFields();
    syncTakenBy();
    const signIn = document.getElementById('exam-f-signin').value;
    document.getElementById('exam-f-signin-hint').textContent = signInHint(signIn);
    document.getElementById('exam-f-password-hint').textContent = passwordHint(signIn);
    const toggle = document.getElementById('exam-f-password-on');
    if (needsPassword(signIn) && !toggle.checked) { toggle.checked = true; onPasswordToggle(); }
  }

  // An assessment from the Weights tab fills in the weight and type, and the label unless one
  // was typed.
  function onGradingChange() {
    const opt = document.getElementById('exam-f-grading').selectedOptions[0];
    if (!opt?.value) return;
    document.getElementById('exam-f-weight').value = opt.dataset.weight;
    const type = TYPE_FOR_GRADING[opt.dataset.cat];
    if (type) { document.getElementById('exam-f-type').value = type; onTypeChange(); }
    const label = document.getElementById('exam-f-label');
    if (!label.value.trim() || label.value === label.dataset.filled) { label.value = opt.dataset.label; label.dataset.filled = label.value; }
  }

  async function saveExam({ original, source, from }) {
    const val = id => document.getElementById(id).value.trim();
    const questions = source.questions || [];
    const problems = []; // [a field's id, what is wrong with it]
    document.querySelectorAll('#exam-settings [aria-invalid]').forEach(field => fieldNote(field, ''));
    // Groups at different times: each group's start; the exam starts with the first.
    const inTurns = groupsOnInForm();
    const sittings = [];
    if (inTurns) {
      document.querySelectorAll('#exam-f-sittings tr[data-sitting]').forEach(row => {
        const d = row.querySelector('.ef-s-date').value, t = row.querySelector('.ef-s-time').value;
        if ((!d || !t) && !Number(row.dataset.students)) return; // a group with nobody in it (or no longer one), left out
        const at = d && t ? new Date(`${d}T${t}`) : null;
        if (!at || isNaN(at)) { problems.push([null, `Give ${groupLabel(row.dataset.sitting)} a date and a time.`]); return; }
        sittings.push({ group: row.dataset.sitting, starts_at: at.toISOString(), hall: row.querySelector('.ef-s-hall').value.trim() });
      });
      if (!sittings.length && !problems.length) problems.push([null, 'Give the groups their dates and times, or turn off Groups at different times.']);
    }
    const first = sittings.length ? new Date(Math.min(...sittings.map(s => Date.parse(s.starts_at)))) : null;
    const date = inTurns ? (first ? toLocalInput(first.toISOString()).slice(0, 10) : '') : val('exam-f-date');
    const time = inTurns ? (first ? toLocalInput(first.toISOString()).slice(11, 16) : '') : val('exam-f-time');
    const starts = inTurns ? first : date ? new Date(`${date}T${time || '00:00'}`) : null;
    const dateOnly = !inTurns && !!date && !time;
    const duration = val('exam-f-duration');
    const signIn = val('exam-f-signin');
    const passwordOn = document.getElementById('exam-f-password-on').checked;
    const password = passwordOn ? val('exam-f-password') : '';
    const clearPassword = !passwordOn && !!original?.has_password;
    const hasPassword = passwordOn && (!!password || !!original?.has_password);
    const weight = val('exam-f-weight');
    if (weight && (parseFloat(weight) < 0 || parseFloat(weight) > 100)) problems.push(['exam-f-weight', 'From 0 to 100.']);
    if (time && !date) problems.push(['exam-f-date', 'Choose the date as well.']);
    if (date && isNaN(starts)) problems.push(['exam-f-date', 'Not a valid date.']);
    if (questions.length || inTurns) {
      const missing = !starts ? 'exam-f-date' : dateOnly ? 'exam-f-time' : !duration ? 'exam-f-duration' : '';
      if (missing) problems.push([missing, 'Needed: the exam has questions.']);
    }
    if (needsPassword(signIn) && questions.length && !hasPassword) problems.push([passwordOn ? 'exam-f-password' : 'exam-f-password-on', 'Students sign in with it.']);
    const leave = document.getElementById('exam-f-lock').checked ? 'cooldown' : 'record';
    const cooldown = Number(val('exam-f-cooldown'));
    if (leave === 'cooldown' && !(Number.isInteger(cooldown) && cooldown >= 5 && cooldown <= 300)) problems.push([null, 'The countdown is 5 to 300 seconds.']);
    if (problems.length) {
      const [id, text] = problems[0], field = id && document.getElementById(id);
      if (!field) toast(text, 'err');
      else { fieldNote(field, text); setTimeout(() => field.focus()); } // once the save is over (trackSave)
      return false;
    }
    if (signIn === 'anonymous' && questions.length && !EX.data.codes.length && original?.sign_in !== 'anonymous') {
      if (!(await confirmDialog('There are no exam codes on the Students tab yet, so nobody can sign in to this exam. Save it anyway?',
        { title: 'No Exam Codes', okLabel: 'Save anyway' }))) return false;
    }

    const exam = {
      id: original?.id || null,
      label: val('exam-f-label'),
      type: val('exam-f-type'),
      starts_at: starts ? starts.toISOString() : null,
      duration_minutes: duration ? parseInt(duration, 10) : null,
      hall: val('exam-f-hall'),
      grading_key: val('exam-f-grading'),
      weight: weight === '' ? null : parseFloat(weight),
      base: parseFloat(val('exam-f-base')) || 100,
      sign_in: signIn,
      shuffle_questions: document.getElementById('exam-f-shuffle').checked,
      settings: {
        watermark: true,
        date_only: dateOnly,
        leave,
        cooldown_seconds: leave === 'cooldown' ? cooldown : settingsOf(original || source).cooldown_seconds,
        clipboard: document.getElementById('exam-f-clipboard').checked,
      },
      visible: document.getElementById('exam-f-visible').checked,
      results_published: document.getElementById('exam-f-published').checked,
      ...(original ? {} : { questions }), // a duplicate copies them; settings never change them
    };
    // The groups' times (none: everyone at the exam's), the sitting of those without a group, and
    // the students moved for this exam.
    if (document.getElementById('exam-f-groups-block')) {
      let moves = {};
      try { moves = JSON.parse(document.getElementById('exam-f-moves').value || '{}') || {}; } catch { }
      const only = document.getElementById('exam-f-only')?.value || null;
      exam.group_plan = only ? { only } : { sittings: inTurns ? sittings : [], others: document.getElementById('exam-f-others')?.value || null, moves };
    }
    try {
      const id = await rpc('exam_save_exam', { p_sheet: EX.course, p_archive: EX.isArchive, p_exam: exam,
        p_password: clearPassword ? '' : (password || null) });
      if (original) original.password = password || (clearPassword ? null : original.password);
      if (original?.results_published && !exam.results_published && original.grading_key) {
        original.results_published = false; // no longer counts as showing the entry's grades
        markGradingDone(EX.course, EX.isArchive, [original.grading_key], false)
          .catch(error => toast(`${gradingLabel(original.grading_key) || 'The assessment'} is still marked Done: ${error.message}`, 'err'));
      }
      toast(original ? 'Saved' : 'Exam added', 'ok');
      // A new exam goes on to its questions; settings opened from one of its views return there.
      if (from !== 'list') {
        EX.view = from;
        lockHeight(document.getElementById('section-body'));
        await loadExamsSection();
        return true;
      }
      const next = !original && !questions.length ? id : null;
      await reloadExams();
      if (next && examById(next)) showQuestions(next);
      return true;
    } catch (error) {
      toast('Save failed: ' + error.message, 'err');
      return false;
    }
  }


  // ════════════════════════════════════════════════════════════════════════
  // Questions editor (inside the Exams tab, once the exam exists)
  // ════════════════════════════════════════════════════════════════════════

  // A to Z, Other last.
  const CODE_LANGUAGES = { c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', javascript: 'JavaScript', matlab: 'MATLAB', python: 'Python', r: 'R', sql: 'SQL', other: 'Other' };
  const num = text => { const n = parseFloat(String(text ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const lines = text => String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  // Answers and tolerances as entered: fmt() rounds to one decimal, which suits weights only.
  const exact = value => (Number.isFinite(Number(value)) ? String(Number(value)) : '');
  // Points to the hundredth (100 shared between 3 is 33.33 each, and 33.34).
  const pts = value => (Number.isFinite(Number(value)) ? NUMBER_2.format(Math.round(Number(value) * 100) / 100) : '');

  async function showQuestions(examId, body = document.getElementById('section-body')) {
    const exam = examById(examId);
    if (!exam || !canManage()) return;
    EX.view = 'questions';
    EX.examId = examId;
    body.onclick = onQuestionsClick;
    body.onchange = onQuestionsChange;
    body.oninput = onQuestionsInput;
    body.onkeydown = onQuestionsKeydown;
    body.onpaste = onQuestionsPaste;
    body.ondragover = onQuestionsDragOver;
    body.ondragleave = onQuestionsDragLeave;
    body.ondrop = onQuestionsDrop;
    EX.linking = null;
    body.innerHTML = questionsViewHtml(exam);
    // Started first, so the cards say their images are loading.
    const imagesLoaded = Promise.all([loadImages(exam), hasPool(exam.questions) ? loadPoolImages() : null]);
    const list = document.getElementById('qe-list');
    const questions = exam.questions || [];
    questions.forEach(q => list.appendChild(makeCard(q, { collapsed: questions.length > 4 })));
    refreshQuestions();
    if (window.Sortable) {
      EX.sortable = Sortable.create(list, { handle: '.qcard-grip', animation: 150, ghostClass: 'qcard-ghost', onEnd: refreshQuestions });
    }
    finishSectionLoad(body);
    imagesLoaded.then(() => {
      if (EX.view === 'questions' && EX.examId === examId) questionCards().forEach(card => { if (isPoolCard(card)) renderPoolCard(card); else { renderCardImages(card); renderOptions(card); } });
    });
  }

  // A card for a question, or for a pool item.
  const makeCard = (q, options) => (isPoolItem(q) ? poolItemCard(q, options) : questionCard(q, options));
  const isPoolCard = card => card?.dataset.type === 'pool';
  const inQuestionEditor = () => S.section === 'exams' && (EX.view === 'questions' || EX.view === 'pool');

  // The questions editor: a floating bar, with the way out and the exam's other views on the
  // left (All exams, Preview, Settings) and the work on the questions on the right (Add
  // question, Select, Fold all, the ⋯ menu, Save); then one card per question. A card folds to
  // a line; open, it is the question ready to edit: the text with its formatting tools, its
  // images, the answer (the correct one marked). Its head moves, duplicates and deletes it.
  // Select turns the bar into a selection bar (select all with the count; points, duplicate,
  // delete; Done) and the cards into a list to tick.
  function questionsViewHtml(exam) {
    const more = [
      { label: 'Preview as a student', icon: 'fa-solid fa-eye', attrs: 'data-qe="preview"', title: 'As a student, in a new tab; nothing is saved' },
      { separator: true },
      { label: 'Select questions', icon: 'fa-regular fa-square-check', attrs: 'data-qe="select"', title: 'Points, duplicate or delete several at once' },
      { label: 'Fold all', icon: 'fa-solid fa-down-left-and-up-right-to-center', attrs: 'data-qe="collapse"' },
      { label: 'Share 100 points evenly', icon: 'fa-solid fa-scale-balanced', attrs: 'data-qe="split-points"' },
      { separator: true },
      { label: 'Import questions', icon: 'fa-solid fa-file-import', attrs: 'data-qe="import"', title: 'From a file, pasted, or another exam' },
      { label: 'Export questions', icon: 'fa-solid fa-file-export', attrs: 'data-qe="export"', title: 'One ZIP, to import elsewhere' },
      { label: 'Exam paper', icon: 'fa-regular fa-file-lines', attrs: 'data-qe="paper"', title: 'Blank, or with the answers and notes (the answer key)' },
    ];
    const notes = [
      exam.submission_count && `<p class="exam-edit-warning"><i class="fa-solid fa-circle-info" aria-hidden="true"></i>
        <span>${exam.submission_count} student${exam.submission_count === 1 ? ' has' : 's have'} submitted. Answers and grades follow their questions; Save shows what a change does before saving.</span></p>`,
      examStatus(exam).key === 'open' && `<p class="exam-edit-warning qe-live"><i class="fa-solid fa-tower-broadcast" aria-hidden="true"></i>
        <span>The exam is open: students get changes within half a minute. A changed question loses their answer to it.</span></p>`,
    ].filter(Boolean).join('');
    return `
      <div class="section-topbar qe-topbar">
        ${examNavHtml(exam, 'questions')}
        <label class="qe-sel-all" title="Select every question, or none"><input type="checkbox" id="qe-select-all" data-no-dirty><span id="qe-select-count">0 selected</span></label>
        <div class="add-bar qe-tools">
          <button type="button" class="btn-sm btn-green qe-add-btn" data-qe="add-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="qe-add-menu"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add question</button>
        </div>
        ${rowMenuHtml(more, { label: 'More: preview, settings, select, import, export, print', className: 'qe-more' })}
        <div class="qe-sel-points"><input type="number" id="qe-select-points" min="0" step="0.5" placeholder="Points" aria-label="Points for each selected question" data-no-dirty><button type="button" class="btn-sm btn-secondary" data-qe="select-points" title="Give each selected question these points">Set</button></div>
        <div class="add-bar qe-sel-actions">
          <button type="button" class="btn-sm btn-secondary" data-qe="select-duplicate"><i class="fa-regular fa-copy" aria-hidden="true"></i> Duplicate</button>
          <button type="button" class="btn-sm btn-red" data-qe="select-delete"><i class="fa-regular fa-trash-can" aria-hidden="true"></i> Delete</button>
        </div>
        <button type="button" class="btn-sm qe-sel-done" data-qe="select-done" title="Stop selecting (Esc)"><i class="fa-solid fa-check" aria-hidden="true"></i> Done</button>
        <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
        ${addMenuHtml(Object.keys(QUESTION_TYPES), !!EX.pool)}
      </div>
      <div class="qe-head">
        <span class="exam-muted" id="qe-summary"></span>
      </div>
      ${notes ? `<div class="qe-notes">${notes}</div>` : ''}
      <div class="qe-list" id="qe-list"></div>
      <div class="qe-empty" id="qe-empty">
        <i class="fa-solid fa-list-check" aria-hidden="true"></i>
        <p><strong>No questions yet.</strong> Add the first one, or import them.</p>
        <p class="form-hint">Without questions, the exam is on paper: you enter its grades on its Grades page.</p>
      </div>`;
  }

  // Add question's menu: the question types, then (in an exam) questions from the pool.
  function addMenuHtml(types, withPool) {
    const item = (id, icon, label, hint) => `<button type="button" role="menuitem" data-qe-add="${id}"><i class="${icon}" aria-hidden="true"></i><span><strong>${x(label)}</strong><small>${x(hint)}</small></span></button>`;
    return `<div class="qe-add-menu" id="qe-add-menu" role="menu" aria-label="Question types" hidden>${types.map(id => item(id, QUESTION_TYPES[id].icon, QUESTION_TYPES[id].label, QUESTION_TYPES[id].hint)).join('')}
      ${withPool ? item('pool', `${POOL_ICON} qe-add-pool`, 'From the pool', `${EX.pool.questions.length} in the course's pool; each student draws their own`) : ''}</div>`;
  }

  // ── A pool item in an exam's questions ──
  // Its head: how many questions it draws, from where, and their points. Open: how many and
  // their points, the modules and types to draw from (none chosen: all), one student's draw
  // (‹ › for another student's), and every question that fits, to leave some out. Questions
  // can be linked so that a student gets one of them at most (kept in the pool, for every exam).
  function poolItemCard(item = {}, { collapsed = false } = {}) {
    const card = document.createElement('article');
    card.className = `qcard qcard-pool${collapsed ? ' is-collapsed' : ''}`;
    card.dataset.type = 'pool';
    card.dataset.qid = typeof item.id === 'string' && item.id && item.id.length <= 40 ? item.id : newQuestionId();
    const list = v => x(JSON.stringify(Array.isArray(v) ? v.filter(s => typeof s === 'string') : []));
    card.innerHTML = `
      <header class="qcard-head">
        <span class="qcard-grip" title="Drag to reorder"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i></span>
        <label class="qcard-select"><input type="checkbox" class="qcard-select-box" data-no-dirty aria-label="Select this item"></label>
        <span class="qcard-num"></span>
        <span class="qcard-type"><i class="${POOL_ICON}" aria-hidden="true"></i><span>From the pool</span></span>
        <span class="qcard-summary"></span>
        <span class="qcard-badges"></span>
        <span class="qcard-actions">
          <button type="button" class="qcard-btn" data-qc="up" title="Move up" aria-label="Move up"><i class="fa-solid fa-arrow-up"></i></button>
          <button type="button" class="qcard-btn" data-qc="down" title="Move down" aria-label="Move down"><i class="fa-solid fa-arrow-down"></i></button>
          <button type="button" class="qcard-btn" data-qc="duplicate" title="Duplicate" aria-label="Duplicate"><i class="fa-regular fa-copy"></i></button>
          <button type="button" class="qcard-btn qcard-delete" data-qc="delete" title="Delete" aria-label="Delete"><i class="fa-regular fa-trash-can"></i></button>
        </span>
        <span class="qcard-points"></span>
        <button type="button" class="qcard-btn qcard-toggle" data-qc="toggle" title="Open or fold" aria-label="Open or fold" aria-expanded="${!collapsed}"><i class="fa-solid fa-chevron-down"></i></button>
      </header>
      <div class="qcard-body">
        <input type="hidden" class="q-pool-modules" value="${list(item.modules)}">
        <input type="hidden" class="q-pool-kinds" value="${list(item.kinds)}">
        <input type="hidden" class="q-pool-exclude" value="${list(item.exclude)}">
        <div class="qpool-row">
          <label class="qpool-num">Draw <input type="number" class="q-pool-count" min="1" max="100" step="1" value="${xn(item.count ?? 5)}" aria-label="Questions to draw"> questions,</label>
          <label class="qpool-num"><input type="number" class="q-points q-pool-points" min="0" step="0.5" value="${xn(item.points ?? 1)}" aria-label="Points for each"> points each</label>
          <span class="qpool-total"></span>
        </div>
        <div class="qpool-filters"></div>
        <p class="qpool-fit" aria-live="polite"></p>
        <details class="qpool-more qpool-sample">
          <summary>See one student's questions</summary>
          <div class="qpool-sample-head">
            <span class="qpool-steps">
              <button type="button" class="qcard-btn" data-qc="pool-prev" title="Another student's" aria-label="The previous student's questions"><i class="fa-solid fa-chevron-left"></i></button>
              <span class="qpool-who" aria-live="polite"></span>
              <button type="button" class="qcard-btn" data-qc="pool-next" title="Another student's" aria-label="The next student's questions"><i class="fa-solid fa-chevron-right"></i></button>
            </span>
            <span class="form-hint">Each student draws their own when they start.</span>
          </div>
          <ol class="qpool-drawn"></ol>
        </details>
        <details class="qpool-more qpool-all">
          <summary></summary>
          <p class="form-hint">Untick a question to leave it out of this exam. It stays in the pool.</p>
          <ul class="qpool-list"></ul>
        </details>
      </div>`;
    renderPoolCard(card);
    return card;
  }

  const readList = input => { try { const v = JSON.parse(input?.value || '[]'); return Array.isArray(v) ? v.filter(s => typeof s === 'string') : []; } catch { return []; } };
  const writeList = (input, values) => { input.value = JSON.stringify([...new Set(values)]); markDirty(); };
  const poolItemOf = card => ({
    id: card.dataset.qid, type: 'pool',
    count: Math.max(0, Math.floor(num(card.querySelector('.q-pool-count').value) ?? 0)),
    points: num(card.querySelector('.q-pool-points').value) ?? 0,
    modules: readList(card.querySelector('.q-pool-modules')), kinds: readList(card.querySelector('.q-pool-kinds')),
    exclude: readList(card.querySelector('.q-pool-exclude')),
  });
  // The pool items of the editor, as they are now (one student's draw spans them all).
  const editorPoolItems = () => questionCards().filter(isPoolCard).map(poolItemOf);

  // A question's first line as plain text, shortened: how a link names it.
  const poolQuestionName = q => {
    const text = formatQuestionText.plain(String(q.prompt || '').split('\n').find(l => l.trim()) || '').trim();
    return text ? (text.length > 90 ? `${text.slice(0, 88)}…` : text) : 'A question with an image';
  };

  // One pool question as a line: its type, its text, its module and whether it is linked (links
  // are made in the question pool); in the list of all that fit, its tick to leave it out. Its
  // text opens the whole question under it (and folds it again), to tell alike ones apart.
  function poolLineHtml(q, { drawn = false, out = false } = {}) {
    const type = QUESTION_TYPES[q.type] || QUESTION_TYPES.short_answer;
    const firstLine = String(q.prompt || '').split('\n').find(l => l.trim())
      || (q.type === 'fill_blanks' ? String(q.template || '').split('\n').find(l => l.trim())?.replace(/\[\[\]\]/g, ' ＿＿ ') || '' : '');
    const text = formatQuestionText.inline(firstLine.replace(/^\s*([-•]|\d+[.)])\s+/, '')) || (q.images?.length ? '<em>An image</em>' : '<em>No text</em>');
    const linked = q.apart ? EX.pool.questions.filter(o => o.apart === q.apart && o.id !== q.id) : [];
    const open = EX.poolPeek?.has(q.id);
    return `<li class="qpool-line${out ? ' is-out' : ''}${open ? ' is-open' : ''}" data-pool-id="${x(q.id)}">
      ${drawn ? '' : `<label class="qpool-include" title="${out ? 'Left out of this exam: tick to draw it again' : 'Can be drawn: untick to leave it out of this exam'}"><input type="checkbox" data-no-dirty data-pool-include ${out ? '' : 'checked'} aria-label="Can be drawn"></label>`}
      <span class="qpool-line-type" title="${x(type.label)}"><i class="${type.icon}" aria-hidden="true"></i></span>
      <button type="button" class="qpool-line-text" data-qc="pool-peek" aria-expanded="${!!open}" title="${open ? 'Fold the question' : 'See the whole question'}"><span class="qpool-line-words">${text}</span><i class="fa-solid fa-chevron-down qpool-line-chevron" aria-hidden="true"></i></button>
      ${q.images?.length ? `<span class="qpool-line-meta" title="${q.images.length} image${q.images.length === 1 ? '' : 's'}"><i class="fa-regular fa-image" aria-hidden="true"></i></span>` : ''}
      <span class="qpool-line-module">${x(moduleLabel(String(q.module || '').trim()))}</span>
      ${linked.length ? `<span class="qpool-link-badge" style="--link-hue:${hashOf(q.apart) % 360}" title="${x(`Linked: a student gets one of these at most\n${linked.map(o => `• ${poolQuestionName(o)}`).join('\n')}`)}"><i class="fa-solid fa-link" aria-hidden="true"></i>${linked.length}</span>` : ''}
      ${open ? `<div class="qpool-full">${poolQuestionFullHtml(q)}</div>` : ''}
    </li>`;
  }

  // A pool question in full: its text, its figures, then its options with the right ones marked,
  // or its answer.
  function poolQuestionFullHtml(q) {
    const optionImages = Array.isArray(q.option_images) ? q.option_images : [];
    const correct = new Set(q.correct_answers || []);
    const options = q.type === 'multiple_select' ? `<ol class="qpool-full-options">${(q.options || []).map((o, i) => {
      const src = typeof optionImages[i] === 'string' && optionImages[i] ? imageSrc(optionImages[i]) : '';
      return `<li class="${correct.has(o) ? 'is-right' : ''}"><span class="qpool-full-letter">${String.fromCharCode(97 + i)})</span>
        ${src ? `<img src="${x(src)}" alt="" class="qpool-full-thumb">` : ''}<span>${formatQuestionText.inline(o)}</span>
        ${correct.has(o) ? '<i class="fa-solid fa-check" aria-label="Correct"></i>' : ''}</li>`;
    }).join('')}${q.allow_other ? `<li><span class="qpool-full-letter">${String.fromCharCode(97 + (q.options || []).length)})</span><span>Other, written in</span></li>` : ''}</ol>` : '';
    const key = q.type === 'multiple_select' ? null : answerKey(q);
    return `${q.prompt ? `<div class="qpool-full-prompt question-prompt">${promptHtml(q.prompt)}</div>` : ''}
      ${questionImagesHtml(q, 'qp-images qpool-full-images')}
      ${options}
      ${key ? `<div class="qpool-full-key"><span class="qpool-full-key-label">${x(key.label)}</span><div>${key.html}</div></div>` : ''}`;
  }

  // Draws, filters and the list of a pool item card, from its fields and the pool as they are.
  function renderPoolCard(card) {
    if (!EX.pool) return;
    const item = poolItemOf(card);
    const sittings = sittingsOf(examById(EX.examId)); // in turns: each group's share
    const all = EX.pool.questions.filter(q => q?.id && QUESTION_TYPES[q.type] && q.type !== 'text_only');
    const fits = poolFits(item), excluded = new Set(item.exclude);
    const candidates = fits.filter(q => !excluded.has(q.id));
    const most = poolMost(item);
    // Modules and types: chips, with how many questions each has (of the chosen types, and of
    // the chosen modules). An item's choice that the pool no longer has stays, to undo.
    const modules = [...poolModules(all)];
    item.modules.forEach(m => { if (!modules.includes(m)) modules.push(m); });
    const kinds = Object.keys(QUESTION_TYPES).filter(t => all.some(q => q.type === t) || item.kinds.includes(t));
    const chip = (attr, value, label, count, on) => `<label class="qpool-chip${on ? ' is-on' : ''}"><input type="checkbox" data-no-dirty ${attr}="${x(value)}" ${on ? 'checked' : ''}><span>${label}</span><em>${count}</em></label>`;
    const ofKinds = q => !item.kinds.length || item.kinds.includes(q.type);
    const ofModules = q => !item.modules.length || item.modules.includes(String(q.module || '').trim());
    card.querySelector('.qpool-filters').innerHTML = all.length ? `
      <div class="qpool-filter" role="group" aria-label="Modules"><span class="qpool-filter-label">Modules</span>
        ${chip('data-pool-module-all', '', 'All', all.filter(ofKinds).length, !item.modules.length)}
        ${modules.map(m => chip('data-pool-module', m, x(moduleLabel(m)), all.filter(q => String(q.module || '').trim() === m && ofKinds(q)).length, item.modules.includes(m))).join('')}</div>
      <div class="qpool-filter" role="group" aria-label="Types"><span class="qpool-filter-label">Types</span>
        ${chip('data-pool-kind-all', '', 'All', all.filter(ofModules).length, !item.kinds.length)}
        ${kinds.map(t => chip('data-pool-kind', t, `<i class="${QUESTION_TYPES[t].icon}" aria-hidden="true"></i>${x(QUESTION_TYPES[t].label)}`, all.filter(q => q.type === t && ofModules(q)).length, item.kinds.includes(t))).join('')}</div>`
      : `<p class="qpool-empty">The course's pool has no questions yet. <button type="button" class="exam-link-btn" data-qe="pool">Add them to the pool</button>, then choose here which to draw from.</p>`;
    // Whether it works: how many fit and what each student gets, or what to change.
    const fit = card.querySelector('.qpool-fit');
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const warn = all.length > 0 && item.count > most;
    fit.hidden = !all.length;
    fit.classList.toggle('is-warn', warn);
    // In turns: whether each group can draw from a share of its own.
    const groupsNote = sittings.length > 1 && !warn && candidates.length
      ? (Math.floor(most / sittings.length) >= item.count ? ` With ${sittings.length} groups, each draws from its own share: groups get no question in common.`
        : ` With ${sittings.length} groups, each draws from its own share first; there are too few for groups to differ completely (${most} for ${sittings.length} × ${item.count}).`) : '';
    fit.innerHTML = !all.length ? '' : `<i class="fa-solid ${warn ? 'fa-triangle-exclamation' : 'fa-circle-check'}" aria-hidden="true"></i><span>${x(
      !candidates.length ? 'No question fits: choose other modules or types.'
        : warn ? `Only ${most} can be drawn for one student${most < candidates.length ? ' (linked questions count once)' : ''}: draw fewer, or choose more modules or types.`
        : `${plural(candidates.length, 'question')} fit. Each student gets ${item.count} of them, at random.${groupsNote}`)}</span>`;
    card.querySelector('.qpool-total').textContent = item.count && item.points ? `${fmt(item.count * item.points)} points in all` : '';
    // One student's draw: the editor's items together, so a question comes once in the exam.
    const items = editorPoolItems();
    if (!items.some(i => i.id === item.id)) items.push(item);
    // In turns: the sample students take the groups in turn.
    const homes = sittings.length > 1 ? sittings.length : 1, home = (EX.sample - 1) % homes;
    const drawn = sampleDraws(items, EX.sample, home, homes)[item.id] || [];
    card.querySelector('.qpool-who').textContent = homes > 1 ? `Student ${EX.sample}, ${groupLabel(sittings[home].group)}` : `Student ${EX.sample}`;
    card.querySelector('.qpool-sample').hidden = !all.length;
    card.querySelector('.qpool-drawn').innerHTML = drawn.length ? drawn.map(q => poolLineHtml(q, { drawn: true })).join('')
      : `<li class="qpool-none">${candidates.length ? 'Nothing left to draw: the other pool items took these questions.' : 'No question fits: choose other modules or types.'}</li>`;
    if (drawn.length < item.count && drawn.length) card.querySelector('.qpool-drawn').insertAdjacentHTML('beforeend', `<li class="qpool-none">Only ${drawn.length} of ${item.count} could be drawn.</li>`);
    // Every question that fits, the left-out ones too.
    const details = card.querySelector('.qpool-all');
    details.hidden = !fits.length;
    const left = fits.filter(q => excluded.has(q.id)).length;
    details.querySelector('summary').innerHTML = `Leave some questions out <span class="exam-muted">${left ? `${left} of ${fits.length} left out` : `${fits.length} can be drawn`}</span>`;
    let bar = details.querySelector('.qpool-bulk');
    if (!bar) {
      details.querySelector('.qpool-list').insertAdjacentHTML('beforebegin', '<div class="qpool-bulk"></div>');
      bar = details.querySelector('.qpool-bulk');
    }
    bar.innerHTML = `<span class="exam-muted">Shift-click: a run. Ctrl-click: a line.</span>
      <button type="button" class="exam-link-btn" data-pool-bulk="in" ${left ? '' : 'disabled'}>Draw all</button>
      <button type="button" class="exam-link-btn" data-pool-bulk="out" ${left === fits.length ? 'disabled' : ''}>Leave all out</button>`;
    details.querySelector('.qpool-list').innerHTML = fits.map(q => poolLineHtml(q, { out: excluded.has(q.id) })).join('');
  }

  // Links two pool questions (from an exam's pool item): saved in the pool at once, for every exam.
  async function linkPoolQuestions(a, b) {
    const qa = EX.pool.questions.find(q => q.id === a), qb = EX.pool.questions.find(q => q.id === b);
    if (!qa || !qb) return;
    const group = qa.apart || qb.apart || newQuestionId();
    // Joining two linked sets makes one.
    const ids = EX.pool.questions.filter(q => q.id === a || q.id === b || (q.apart && (q.apart === qa.apart || q.apart === qb.apart))).map(q => q.id);
    await savePoolLink(ids, group);
  }
  async function savePoolLink(ids, group) {
    try {
      EX.pool.questions = await rpc('exam_link_pool', { p_sheet: EX.course, p_archive: EX.isArchive, p_ids: ids, p_apart: group });
      EX.pool.updated_at = new Date().toISOString();
    } catch (error) {
      toast(`The link was not saved: ${error.message}`, 'err');
    }
    EX.linking = null;
    refreshQuestions();
  }

  // Clicks inside a pool item card; true when handled.
  async function onPoolCardClick(card, btn, e) {
    const line = e.target.closest('[data-pool-id]');
    const id = line?.dataset.poolId;
    switch (btn?.dataset.qc) {
      case 'pool-peek': {
        (EX.poolPeek ||= new Set());
        if (EX.poolPeek.has(id)) EX.poolPeek.delete(id); else EX.poolPeek.add(id);
        renderPoolCard(card);
        return true;
      }
      case 'pool-prev': EX.sample = Math.max(1, EX.sample - 1); break;
      case 'pool-next': EX.sample += 1; break;
      case 'pool-leave-out': {
        const input = card.querySelector('.q-pool-exclude');
        writeList(input, [...readList(input), id]);
        break;
      }
      case 'pool-link':
        if (!EX.linking || EX.linking.id === id) { EX.linking = EX.linking ? null : { id }; break; }
        await linkPoolQuestions(EX.linking.id, id);
        return true;
      case 'pool-link-cancel': EX.linking = null; break;
      case 'pool-unlink': {
        // Out of its set; a set of one is no link.
        const source = EX.pool.questions.find(q => q.id === EX.linking?.id);
        const rest = EX.pool.questions.filter(q => source?.apart && q.apart === source.apart && q.id !== source.id);
        await savePoolLink([source?.id, ...(rest.length === 1 ? [rest[0].id] : [])].filter(Boolean), null);
        return true;
      }
      default: return false;
    }
    refreshQuestions();
    return true;
  }

  // The list of questions that fit a pool item, as in a file list: Shift-click ticks or unticks
  // every line from the last one clicked to this one, as this one goes; Ctrl-click (Cmd on a
  // Mac) anywhere on a line ticks or unticks it. Draw all / Leave all out for the whole list.
  // Synchronous, so a modified click on a box is stopped before the box changes. True: handled.
  function onPoolLineSelect(card, e) {
    const bulk = e.target.closest('[data-pool-bulk]');
    if (bulk && card.contains(bulk)) {
      e.preventDefault();
      const ids = [...card.querySelectorAll('.qpool-all [data-pool-id]')].map(l => l.dataset.poolId);
      const input = card.querySelector('.q-pool-exclude');
      const rest = readList(input).filter(id => !ids.includes(id));
      writeList(input, bulk.dataset.poolBulk === 'out' ? [...rest, ...ids] : rest);
      refreshQuestions();
      return true;
    }
    const line = e.target.closest('.qpool-all [data-pool-id]');
    if (!line || !card.contains(line)) return false;
    const box = e.target.closest('[data-pool-include]');
    const id = line.dataset.poolId;
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (box) card._poolAnchor = id; // a plain tick: the box changes as usual
      return false;
    }
    e.preventDefault();
    const ids = [...card.querySelectorAll('.qpool-all [data-pool-id]')].map(l => l.dataset.poolId);
    const input = card.querySelector('.q-pool-exclude');
    const out = new Set(readList(input));
    const leave = !out.has(id); // this line's new state, for the whole run
    let run = [id];
    if (e.shiftKey && ids.includes(card._poolAnchor)) {
      const a = ids.indexOf(card._poolAnchor), b = ids.indexOf(id);
      run = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    }
    run.forEach(v => (leave ? out.add(v) : out.delete(v)));
    writeList(input, [...out]);
    card._poolAnchor = id;
    window.getSelection?.()?.removeAllRanges(); // Shift-click selects the text in between
    refreshQuestions();
    return true;
  }

  // The chips and ticks of a pool item card: they change its hidden fields (which are saved).
  function onPoolCardChange(card, el) {
    const set = (sel, values) => writeList(card.querySelector(sel), values);
    if (el.matches('[data-pool-module-all]')) set('.q-pool-modules', []);
    else if (el.matches('[data-pool-module]')) {
      const now = readList(card.querySelector('.q-pool-modules')).filter(m => m !== el.dataset.poolModule);
      set('.q-pool-modules', el.checked ? [...now, el.dataset.poolModule] : now);
    } else if (el.matches('[data-pool-kind-all]')) set('.q-pool-kinds', []);
    else if (el.matches('[data-pool-kind]')) {
      const now = readList(card.querySelector('.q-pool-kinds')).filter(t => t !== el.dataset.poolKind);
      set('.q-pool-kinds', el.checked ? [...now, el.dataset.poolKind] : now);
    } else if (el.matches('[data-pool-include]')) {
      const id = el.closest('[data-pool-id]').dataset.poolId;
      const now = readList(card.querySelector('.q-pool-exclude')).filter(v => v !== id);
      set('.q-pool-exclude', el.checked ? now : [...now, id]);
    } else return false;
    refreshQuestions();
    return true;
  }

  // An option: whether it is the correct one, its letter (students see a, b, c… in their own
  // order), an image if it has one, its text.
  function optionRowHtml(text = '', correct = false, image = '') {
    return `<div class="q-option${correct ? ' is-correct' : ''}">
      <input type="hidden" class="q-opt-image" value="${x(image)}">
      <label class="q-opt-check" title="The correct answer"><input type="checkbox" class="q-opt-correct" ${correct ? 'checked' : ''} aria-label="The correct answer"><i class="fa-solid fa-check" aria-hidden="true"></i></label>
      <span class="q-opt-letter" aria-hidden="true"></span>
      <span class="q-opt-thumb"></span>
      <input type="text" class="q-opt-text" value="${x(text)}" aria-label="Option" placeholder="Option">
      <button type="button" class="qcard-btn" data-qc="option-image" title="An image for this option" aria-label="Add an image to this option"><i class="fa-regular fa-image"></i></button>
      <button type="button" class="qcard-btn" data-qc="remove-option" title="Remove option" aria-label="Remove option"><i class="fa-solid fa-xmark"></i></button>
      <div class="q-opt-shows" hidden></div>
    </div>`;
  }

  // Text and markup written only when they differ: refreshQuestions runs on every keystroke,
  // and rewriting every card each time made long lists lag.
  const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
  const setHtml = (el, html) => { if (el && el._html !== html) { el.innerHTML = html; el._html = html; } };

  // The options' letters and images, as they are now.
  function renderOptions(card) {
    const other = card.querySelector('.q-allow-other')?.checked;
    const otherRow = card.querySelector('.q-other-row');
    if (otherRow) {
      otherRow.hidden = !other;
      card.querySelector('.q-add-other').hidden = !!other;
      setText(otherRow.querySelector('.q-opt-letter'), `${String.fromCharCode(97 + card.querySelectorAll('.q-option').length)})`);
    }
    card.querySelectorAll('.q-option').forEach((row, i) => {
      setText(row.querySelector('.q-opt-letter'), `${String.fromCharCode(97 + i)})`);
      renderOptionShows(row);
      const id = row.querySelector('.q-opt-image').value, src = id && imageSrc(id);
      row.classList.toggle('has-image', !!id);
      setHtml(row.querySelector('.q-opt-thumb'), !id ? '' : `${src ? `<img src="${x(src)}" alt="" draggable="false">` : '<i class="fa-regular fa-image" aria-hidden="true"></i>'}
        <button type="button" class="q-image-remove" data-qc="remove-option-image" title="Remove the image" aria-label="Remove the image"><i class="fa-solid fa-xmark"></i></button>`);
    });
  }

  // One question as an editable card. Every type's fields are kept, so switching type and
  // back loses nothing; only the current type's are saved.
  // pool: a question of the course's pool (its module and links; no points, the exam's pool
  // item gives them).
  function questionCard(q = {}, { collapsed = false, pool = EX.view === 'pool' } = {}) {
    const types = Object.keys(QUESTION_TYPES).filter(id => !pool || id !== 'text_only');
    const type = types.includes(q.type) ? q.type : pool && q.type === 'text_only' ? 'long_answer' : QUESTION_TYPES[q.type] ? q.type : 'short_answer';
    const options = Array.isArray(q.options) && q.options.length ? q.options : ['', '', '', ''];
    const optionImages = Array.isArray(q.option_images) ? q.option_images : [];
    const correct = new Set(q.correct_answers || []);
    // A question keeps the id it came with (the server checks ids), so its answers follow it.
    const qid = typeof q.id === 'string' && q.id && q.id.length <= 40 ? q.id : newQuestionId();
    const size = IMAGE_SIZES[q.image_size] ? q.image_size : 'medium';
    const card = document.createElement('article');
    card.className = `qcard${pool ? ' is-pool-question' : ''}${collapsed ? ' is-collapsed' : ''}`;
    card.dataset.type = type;
    card.dataset.qid = qid;
    card.innerHTML = `
      <header class="qcard-head">
        <span class="qcard-grip" title="Drag to reorder${pool ? ', also to another module' : ''}"><i class="fa-solid fa-grip-vertical" aria-hidden="true"></i></span>
        <label class="qcard-select"><input type="checkbox" class="qcard-select-box" data-no-dirty aria-label="Select this question"></label>
        <span class="qcard-num"></span>
        <span class="qcard-type"><i class="${QUESTION_TYPES[type].icon}" aria-hidden="true"></i><span>${x(QUESTION_TYPES[type].label)}</span></span>
        <label class="qcard-type-pick"><span class="sr-only">Type</span>
          <select class="q-type">${types.map(id => `<option value="${id}" ${id === type ? 'selected' : ''}>${x(QUESTION_TYPES[id].label)}</option>`).join('')}</select></label>
        <span class="qcard-summary"></span>
        <span class="qcard-badges"></span>
        <span class="qcard-actions">
          ${pool ? `<button type="button" class="qcard-btn" data-qc="link" title="Link: a student gets one of them at most" aria-label="Link with another question"><i class="fa-solid fa-link"></i></button>
            <button type="button" class="qcard-btn" data-qc="unlink" title="Unlink this question" aria-label="Unlink this question" hidden><i class="fa-solid fa-link-slash"></i></button>` : ''}
          <button type="button" class="qcard-btn" data-qc="up" title="Move up" aria-label="Move up"><i class="fa-solid fa-arrow-up"></i></button>
          <button type="button" class="qcard-btn" data-qc="down" title="Move down" aria-label="Move down"><i class="fa-solid fa-arrow-down"></i></button>
          <button type="button" class="qcard-btn" data-qc="duplicate" title="Duplicate" aria-label="Duplicate"><i class="fa-regular fa-copy"></i></button>
          <button type="button" class="qcard-btn qcard-delete" data-qc="delete" title="Delete" aria-label="Delete"><i class="fa-regular fa-trash-can"></i></button>
        </span>
        <span class="qcard-points"></span>
        <label class="qcard-points-edit q-points-wrap"><input type="number" class="q-points" min="0" step="0.5" value="${xn(q.points ?? 1)}" aria-label="Points"><span>points</span></label>
        <button type="button" class="qcard-btn qcard-toggle" data-qc="toggle" title="Open or fold" aria-label="Open or fold" aria-expanded="${!collapsed}"><i class="fa-solid fa-chevron-down"></i></button>
      </header>
      <div class="qcard-body">
        ${pool ? `<input type="hidden" class="q-apart" value="${x(typeof q.apart === 'string' ? q.apart : '')}">
          <div class="qcard-row q-module-row"><div class="form-group"><label class="form-label">Module</label>
            <select class="q-module">${poolGroupModules().map(m => `<option value="${x(m)}" ${m === String(q.module || '').trim() ? 'selected' : ''}>${x(moduleLabel(m))}</option>`).join('')}</select></div></div>` : ''}
        <div class="form-group q-text">
          <div class="q-editor">
            <div class="q-text-head">${toolbarHtml()}</div>
            <textarea class="q-prompt" rows="3" aria-label="${type === 'text_only' ? 'Text' : 'Question'}">${x(q.prompt || '')}</textarea>
          </div>
          <div class="q-shows-as" hidden><span class="q-shows-as-label">Shows as</span><div class="q-shows-as-text"></div></div>
          <input type="file" class="q-image-input" hidden data-no-dirty accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple>
          <input type="hidden" class="q-image-ids" value="${x(imageIdsOf([q]).join(','))}">
          <input type="hidden" class="q-image-size" value="${size}">
        </div>
        <div class="q-part" data-part="multiple_select">
          <p class="q-part-title">Answer options <span class="label-note">tick the correct one</span>${HELP_BTN}</p>
          <div class="q-options">${options.map((o, i) => optionRowHtml(o, correct.has(o), typeof optionImages[i] === 'string' ? optionImages[i] : '')).join('')}</div>
          <input type="checkbox" class="q-allow-other" hidden ${q.allow_other ? 'checked' : ''}>
          <div class="q-other-row" ${q.allow_other ? '' : 'hidden'}>
            <span class="q-opt-check is-other" aria-hidden="true"><i class="fa-solid fa-pen"></i></span>
            <span class="q-opt-letter" aria-hidden="true"></span>
            <span class="q-other-text">Other: <span class="label-note">the student writes their own answer, graded by hand</span></span>
            <button type="button" class="qcard-btn" data-qc="remove-other" title="Remove Other" aria-label="Remove Other"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <input type="file" class="q-opt-image-input" hidden data-no-dirty accept="image/png,image/jpeg,image/webp,image/gif,image/bmp">
          <div class="q-option-adds">
            <button type="button" class="exam-link-btn q-add-option" data-qc="add-option"><i class="fa-solid fa-plus"></i> Add option</button>
            <button type="button" class="exam-link-btn q-add-other" data-qc="add-other" ${q.allow_other ? 'hidden' : ''} title="An option where students write their own answer"><i class="fa-solid fa-plus"></i> Add “Other”</button>
          </div>
          <p class="form-hint q-help-text" hidden>Enter adds an option; pasting lines adds one each.</p>
        </div>
        <div class="q-part" data-part="true_false">
          <p class="q-part-title">Correct answer</p>
          <div class="q-seg q-tf" role="radiogroup" aria-label="Correct answer">${[['true', 'True'], ['false', 'False']].map(([value, label]) =>
            `<label><input type="radio" class="q-tf-value" name="tf-${qid}" value="${value}" ${q.type === 'true_false' && String(q.answer) === value ? 'checked' : ''}><span>${label}</span></label>`).join('')}</div>
        </div>
        <div class="q-part" data-part="short_answer">
          <p class="q-part-title">Accepted answers <span class="label-note">one per line; capitals and extra spaces don't matter; none: graded by hand</span></p>
          <textarea class="q-accepted" rows="2" aria-label="Accepted answers">${x((q.accepted_answers || []).join('\n'))}</textarea>
        </div>
        <div class="q-part" data-part="numeric">
          <p class="q-part-title">Correct answer</p>
          <div class="qcard-row qcard-row-3">
            <div class="form-group"><label class="form-label">Answer</label>
              <input type="text" inputmode="decimal" class="q-answer" value="${xn(q.type === 'numeric' ? q.answer : '')}"></div>
            <div class="form-group"><label class="form-label">Tolerance (±)</label>
              <input type="text" inputmode="decimal" class="q-tolerance" value="${xn(q.tolerance)}" placeholder="Exact"></div>
            <div class="form-group"><label class="form-label">Unit <span class="label-note">shown to students</span></label>
              <input type="text" class="q-unit" value="${x(q.unit || '')}"></div>
          </div>
        </div>
        <div class="q-part" data-part="fill_blanks">
          <p class="q-part-title">Text with blanks <span class="label-note">write it, then select each answer and press Blank</span>
${HELP_BTN}
            <button type="button" class="btn-secondary q-tool q-tool-wide q-add-blank" data-qc="add-blank" title="Make the selection a blank"><i class="fa-solid fa-i-cursor" aria-hidden="true"></i><span>Blank</span></button></p>
          <textarea class="q-blanks" rows="3" spellcheck="false" aria-label="Text with blanks">${x(type === 'fill_blanks' ? joinBlanks(q.template, blankAnswersOf(q)) : '')}</textarea>
          <div class="q-shows-as q-blanks-shows" hidden><span class="q-shows-as-label">Shows as</span><div class="q-shows-as-text"></div></div>
          <p class="form-hint q-help-text" hidden>Select an answer and press Blank. Several answers: [[2|two]]; an empty blank is graded by hand.
            A table: a row a line, cells separated by &amp;.</p>
        </div>
        <div class="q-allowed-row">
          <label class="q-allowed-pick"><span>Students can type</span>
            <select class="q-allowed">${Object.entries(ALLOWED_CHARS).map(([id, label]) => `<option value="${id}" ${(q.allowed || '') === id ? 'selected' : ''}>${x(label)}</option>`).join('')}</select></label>
          <span class="q-allowed-custom" ${q.allowed === 'custom' ? '' : 'hidden'}>
            <input type="text" class="q-allowed-chars" value="${x(q.allowed_chars || '')}" aria-label="Allowed characters" spellcheck="false" autocomplete="off"></span>
        </div>
        <div class="q-part" data-part="long_answer">
          <p class="q-part-title">Model answer <span class="label-note">autograde scores how much of it an answer covers</span></p>
          <textarea class="q-model" rows="3">${x(type === 'long_answer' && typeof q.answer === 'string' ? q.answer : '')}</textarea>
          <div class="q-shows-as q-model-shows" hidden><span class="q-shows-as-label">Shows as</span><div class="q-shows-as-text"></div></div>
          <details class="q-more"${type === 'long_answer' && q.content ? ' open' : ''}>
            <summary>Starting text <span class="label-note">already in the answer box</span></summary>
            <textarea class="q-content" rows="2" aria-label="Starting text">${x(type === 'long_answer' ? q.content || '' : '')}</textarea>
          </details>
        </div>
        <div class="q-part" data-part="code">
          <div class="qcard-row"><div class="form-group"><label class="form-label">Language</label>
            <select class="q-language">${Object.entries(CODE_LANGUAGES).map(([id, label]) => `<option value="${id}" ${(q.language || 'python') === id ? 'selected' : ''}>${label}</option>`).join('')}</select></div></div>
          <label class="form-label">Starter code</label>
          <textarea class="q-code" rows="6" spellcheck="false">${x(type === 'code' ? q.content || '' : '')}</textarea>
        </div>
        <div class="q-part" data-part="attachment">
          <div class="qcard-row">
            <div class="form-group"><label class="form-label">Allowed file types</label>
              <input type="text" class="q-file-types" placeholder="Any" value="${x((q.allowed_types || []).join(', '))}"></div>
            <div class="form-group"><label class="form-label">Largest file (MB)</label>
              <input type="number" class="q-file-size" min="1" step="1" value="${xn(q.max_size_mb)}" placeholder="50"></div>
          </div>
        </div>
        <div class="q-figures" hidden>
          <div class="q-figures-head"><p class="q-part-title">Figures <span class="label-note q-figures-note"></span></p>
            <label class="q-figures-fill" title="Each figure across the question's full width, one under another"><input type="checkbox" class="q-image-fill" ${size === 'full' ? 'checked' : ''}>Fill the width</label></div>
          <div class="q-images"></div>
          <p class="form-hint q-figures-hint" hidden></p>
        </div>
        <details class="q-explain"${q.explanation ? ' open' : ''}>
          <summary>Notes for grading <span class="label-note">shown to you when grading</span></summary>
          <textarea class="q-explanation" rows="2">${x(q.explanation || '')}</textarea>
        </details>
      </div>`;
    applyCardType(card, type);
    renderCardImages(card);
    renderOptions(card);
    renderShowsAs(card);
    return card;
  }

  // ── Question images ──
  const cardImageIds = card => card.querySelector('.q-image-ids').value.split(',').filter(Boolean);
  function setCardImageIds(card, ids) {
    card.querySelector('.q-image-ids').value = ids.join(',');
    renderCardImages(card);
    markDirty();
  }

  // The card's images (still loading, or gone if they never arrive), then any being added.
  function renderCardImages(card) {
    const holder = card.querySelector('.q-images');
    const adding = [...holder.querySelectorAll('.q-image.is-adding')];
    holder.innerHTML = cardImageIds(card).map((id, i) => {
      const src = imageSrc(id);
      const note = _imagesLoading ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Loading' : '<i class="fa-regular fa-image" aria-hidden="true"></i>Not found';
      return `<figure class="q-image${src ? '' : ' is-missing'}" data-image-id="${x(id)}">
        ${src ? `<img src="${x(src)}" alt="Image ${i + 1}" draggable="false" onload="window.examFigureShape?.(this)">` : `<span class="q-image-note">${note}</span>`}
        ${src ? '<button type="button" class="q-image-expand" data-qc="expand-image"></button>' : ''}
        <button type="button" class="q-image-remove" data-qc="remove-image" title="Remove image" aria-label="Remove image ${i + 1}"><i class="fa-solid fa-xmark"></i></button>
      </figure>`;
    }).join('');
    adding.forEach(tile => holder.appendChild(tile));
    card.querySelector('.q-figures').hidden = !cardImageIds(card).length && !adding.length;
    setFiguresExpanded(card, holder.classList.contains('is-expanded') && cardImageIds(card).length > 0);
  }

  // Figures are small here; the button on one shows them all at the size students see (and back).
  function setFiguresExpanded(card, expanded) {
    const holder = card.querySelector('.q-images');
    holder.classList.toggle('is-expanded', expanded);
    const label = expanded ? 'Make it small again' : 'See it at the size students see';
    holder.querySelectorAll('.q-image-expand').forEach(btn => {
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(expanded));
      btn.innerHTML = `<i class="fa-solid ${expanded ? 'fa-down-left-and-up-right-to-center' : 'fa-up-right-and-down-left-from-center'}" aria-hidden="true"></i>`;
    });
    const hint = card.querySelector('.q-figures-hint');
    hint.hidden = !expanded;
    if (expanded) hint.textContent = imageLayoutHint(holder.dataset.layout || '');
  }

  // Figures have one size for their shape, as on the exam page (taking.js shapeFigures): here
  // they show at that size, and the line under them says where they go.
  const WIDE_FIGURE = 1.6;
  const IMAGE_LAYOUT_HINTS = {
    wide: 'The size students see: a wide figure goes across the question, up to 460 px tall.',
    side: 'The size students see: the answer goes beside it (on phones under it).',
    row: 'The size students see: side by side, in frames of one height.',
    full: 'The size students see: each across the full width, one under another.',
  };
  const IMAGE_LAYOUT_NOTES = { wide: 'across the question', side: 'beside the answer', row: 'side by side', full: 'across the full width' };
  const imageLayoutHint = layout => `${IMAGE_LAYOUT_HINTS[layout] || 'The size students see.'} They can click a figure to see it larger. Best 1600 to 2000 px wide.`;
  // Fill the width (image_size 'full'): every figure of the question across it, whatever its shape.
  window.examFigureShape = img => {
    const holder = img.closest('.q-images');
    const images = [...(holder?.querySelectorAll('img') || [])];
    if (!images.length || images.some(i => !i.naturalWidth)) return;
    const fill = holder.closest('.qcard')?.querySelector('.q-image-size')?.value === 'full';
    const layout = fill ? 'full' : images.length > 1 ? 'row' : images[0].naturalWidth / images[0].naturalHeight >= WIDE_FIGURE ? 'wide' : 'side';
    holder.dataset.layout = layout;
    const card = holder.closest('.qcard');
    const note = card?.querySelector('.q-figures-note');
    if (note) note.textContent = `students see ${images.length > 1 ? 'them' : 'it'} ${IMAGE_LAYOUT_NOTES[layout]}`;
    const hint = card?.querySelector('.q-figures-hint');
    if (hint && !hint.hidden) hint.textContent = imageLayoutHint(layout);
  };

  // Scales an image down, on white (transparent drawings stay readable on dark screens), and
  // keeps the smaller of WebP and PNG: PNG is smaller for drawings and screenshots.
  async function shrinkImage(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { throw new Error('the browser cannot read this image'); }
    const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    const tries = await Promise.all([encode('image/webp', 0.9), encode('image/png')]);
    let blob = tries.filter(b => b && ['image/webp', 'image/png'].includes(b.type)).sort((a, b) => a.size - b.size)[0];
    if (!blob || blob.size > IMAGE_MAX_BYTES) blob = await encode('image/jpeg', 0.85);
    if (!blob || blob.size > IMAGE_MAX_BYTES) throw new Error('it is too large, even scaled down');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('it could not be read'));
      reader.readAsDataURL(blob);
    });
    return { mime: blob.type, dataUrl };
  }

  // Saves an image for the course's questions; returns its id.
  async function saveImage(file) {
    const { mime, dataUrl } = await shrinkImage(file);
    const id = await rpc('exam_add_image', { p_sheet: EX.course, p_archive: EX.isArchive, p_mime: mime, p_data: dataUrl });
    EX.images[id] = dataUrl;
    return id;
  }

  // Chosen, pasted or dropped images, added to the card one by one.
  async function addCardImages(card, files) {
    const images = files.filter(f => /^image\//.test(f.type));
    if (!images.length) { toast('Choose an image: PNG, JPEG or WebP', 'err'); return; }
    setCollapsed(card, false);
    for (const file of images) {
      const tile = document.createElement('figure');
      tile.className = 'q-image is-adding';
      tile.innerHTML = '<span class="q-image-note"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Adding</span>';
      card.querySelector('.q-images').appendChild(tile);
      card.querySelector('.q-figures').hidden = false;
      try {
        const id = await saveImage(file);
        tile.remove();
        setCardImageIds(card, [...cardImageIds(card), id]);
      } catch (error) {
        tile.remove();
        toast(`Could not add ${file.name || 'the image'}: ${error.message}`, 'err');
      }
    }
    if (card.isConnected) refreshQuestions();
  }

  // Images by id for the exam's saved questions, fetched once per exam.
  let _imagesLoading = 0;

  // An image's address for the page: a blob made once from its data. Images come as data
  // (megabytes each), which written into the page's HTML on every render made the questions
  // editor and the grading page slow to open and to move through.
  const _imageSrcs = new Map(); // id → { data, url }
  function imageSrc(id) {
    const data = id ? EX.images[id] : '';
    if (!data || !data.startsWith('data:')) return data || '';
    const known = _imageSrcs.get(id);
    if (known?.data === data) return known.url;
    try {
      const comma = data.indexOf(',');
      const mime = (data.slice(5, comma).split(';')[0]) || 'image/png';
      const binary = atob(data.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      if (known) URL.revokeObjectURL(known.url);
      _imageSrcs.set(id, { data, url });
      return url;
    } catch {
      return data;
    }
  }
  // The images of the exam's questions and, with subs, of the questions those submissions drew
  // from the pool (a pool exam's own questions are only its pool items, without images). An id
  // is asked for once: one deleted since does not fetch them all again each time.
  const _askedImages = new WeakMap(); // EX.images → the ids asked for
  let _imageFetch = null;
  async function loadImages(exam, subs = []) {
    if (_imageFetch) await _imageFetch.catch(() => {});
    if (!_askedImages.has(EX.images)) _askedImages.set(EX.images, new Set());
    const asked = _askedImages.get(EX.images);
    const ids = allImageIdsOf([...(exam.questions || []), ...subs.flatMap(s => subQuestions(exam, s))])
      .filter(id => !(id in EX.images) && !asked.has(id));
    if (!ids.length) return;
    ids.forEach(id => asked.add(id));
    _imagesLoading++;
    try {
      _imageFetch = rpc('exam_get_images', { p_exam_id: exam.id });
      Object.assign(EX.images, await _imageFetch);
    } catch (error) {
      ids.forEach(id => asked.delete(id));
      toast(`The question images did not load: ${error.message}`, 'err');
    } finally {
      _imagesLoading--;
      _imageFetch = null;
    }
  }

  const imageFilesOf = dataTransfer => [...(dataTransfer?.files || [])].filter(f => /^image\//.test(f.type));
  const draggingFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');

  function onQuestionsDragOver(e) {
    if (!inQuestionEditor() || !draggingFiles(e)) return;
    const card = e.target.closest('.qcard');
    document.querySelectorAll('.qcard.is-drop-target').forEach(c => { if (c !== card) c.classList.remove('is-drop-target'); });
    if (!card) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    card.classList.add('is-drop-target');
  }

  function onQuestionsDragLeave(e) {
    const card = e.target.closest?.('.qcard');
    if (card && !card.contains(e.relatedTarget)) card.classList.remove('is-drop-target');
  }

  function onQuestionsDrop(e) {
    if (!inQuestionEditor() || !draggingFiles(e)) return;
    const card = e.target.closest('.qcard');
    document.querySelectorAll('.qcard.is-drop-target').forEach(c => c.classList.remove('is-drop-target'));
    if (!card) return;
    e.preventDefault();
    addCardImages(card, [...e.dataTransfer.files]);
  }

  function applyCardType(card, type) {
    card.dataset.type = type;
    card.querySelectorAll('.q-part').forEach(p => { p.hidden = p.dataset.part !== type; });
    // What students may type: a line at the foot of the answer's box, with this type's choices.
    const allowedRow = card.querySelector('.q-allowed-row');
    allowedRow.hidden = !ALLOWS.includes(type);
    if (ALLOWS.includes(type)) {
      card.querySelector(`.q-part[data-part="${type}"]`).append(allowedRow);
      const select = allowedRow.querySelector('.q-allowed'), value = select.value;
      const ids = ALLOWED_FOR[type].includes(value) ? ALLOWED_FOR[type] : [...ALLOWED_FOR[type], value];
      select.innerHTML = ids.map(id => `<option value="${id}">${x(allowedLabel(type, id))}</option>`).join('');
      select.value = value;
    }
    card.querySelector('.q-points-wrap').hidden = type === 'text_only' || card.classList.contains('is-pool-question');
    card.querySelector('.q-explain').hidden = type === 'text_only';
    const prompt = card.querySelector('.q-prompt');
    prompt.setAttribute('aria-label', type === 'text_only' ? 'Text' : 'Question');
    prompt.placeholder = type === 'text_only' ? 'Instructions or a heading'
      : type === 'fill_blanks' ? 'What to do, e.g. Balance the equation. Paste or drop an image to add it.'
      : 'Type the question. Paste or drop an image to add it.';
    renderShowsAs(card);
    card.querySelector('.qcard-type').innerHTML = `<i class="${QUESTION_TYPES[type].icon}" aria-hidden="true"></i><span>${x(QUESTION_TYPES[type].label)}</span>`;
  }

  const questionCards = () => [...document.querySelectorAll('#qe-list .qcard')];

  // Numbers, summaries, totals and the empty state, after any change. A question with text
  // shows in its head what it still needs (cardProblems), so it shows while folded too.
  function refreshQuestions() {
    const cards = questionCards();
    const inPool = EX.view === 'pool';
    // Pool items: one student's draw spans them all, so a change to any (or to their order, the
    // student shown, a link, the pool) draws them again.
    const poolCards = cards.filter(isPoolCard);
    const poolSig = poolCards.length ? JSON.stringify([editorPoolItems(), EX.sample, EX.linking?.id, EX.pool?.questions]) : '';
    if (poolSig !== EX.poolSig) {
      EX.poolSig = poolSig;
      poolCards.forEach(renderPoolCard);
    }
    let n = 0, points = 0, attention = 0, infos = 0;
    // Information stays where it is: each starts a part of the exam, the questions under it (up to
    // the next information) stay under it, and Shuffle questions mixes them only among themselves.
    // Its head says which questions those are.
    const parts = new Map();
    if (!inPool) {
      let count = 0, open = null;
      cards.forEach(card => {
        if (card.dataset.type === 'text_only') {
          if (open) open.to = count;
          parts.set(card, open = { from: count + 1, to: count });
        } else count += isPoolCard(card) ? poolItemOf(card).count : 1;
      });
      if (open) open.to = count;
    }
    const shuffled = examById(EX.examId)?.shuffle_questions !== false;
    const partBadge = card => {
      const part = parts.get(card);
      if (!part) return '';
      const label = part.to < part.from ? 'After the last question' : part.to === part.from ? `Before question ${part.from}` : `Before questions ${part.from}–${part.to}`;
      const title = `Stays where it is. ${part.to < part.from ? 'No question comes after it.' : `Questions ${part.from}${part.to > part.from ? `–${part.to}` : ''} come under it${shuffled ? ', shuffled only among themselves' : ''}, up to the next information.`}`;
      return `<span class="qcard-badge is-part" title="${x(title)}"><i class="fa-solid fa-thumbtack" aria-hidden="true"></i>${x(label)}</span>`;
    };
    // How many questions share each link, counted once (not per card).
    const links = inPool ? linkCounts(cards) : null;
    _shortfalls = null;
    cards.forEach((card, i) => {
      if (isPoolCard(card)) {
        // A pool item numbers the questions it draws, and counts their points.
        const item = poolItemOf(card), first = n + 1;
        n += item.count;
        points += item.count * item.points;
        setText(card.querySelector('.qcard-num'), item.count > 1 ? `${first}–${n}` : item.count ? String(first) : '0');
        setText(card.querySelector('.qcard-summary'), poolSummary(item));
        setText(card.querySelector('.qcard-points'), `${item.count} × ${pts(item.points)} pt`);
        // Fewer than asked: the pool has too few, or (with other pool items or linked questions
        // taking some) some students would draw fewer.
        const short = EX.pool ? poolShortfall(item) : null;
        const issue = cardProblems(card)[0]?.[2] || (EX.pool && item.count > poolMost(item) ? `Only ${poolMost(item)} can be drawn`
          : short != null ? `Only ${short} can be drawn beside the other pool items: they share questions or links` : '');
        if (issue) attention++;
        setHtml(card.querySelector('.qcard-badges'), issue ? `<span class="qcard-badge is-warn">${x(issue)}</span>` : '');
        card.querySelector('[data-qc="up"]').disabled = i === 0;
        card.querySelector('[data-qc="down"]').disabled = i === cards.length - 1;
        return;
      }
      const type = card.dataset.type;
      const info = type === 'text_only';
      if (info) infos++;
      // The pool's questions have no numbers: their order means nothing.
      setHtml(card.querySelector('.qcard-num'), inPool ? '' : info ? '<i class="fa-solid fa-circle-info" aria-hidden="true"></i>' : String(++n));
      if (!info && inPool) n++;
      // Fill in the blanks without words of its own: its line, the blanks as gaps.
      const firstLine = card.querySelector('.q-prompt').value.split('\n').find(l => l.trim())
        || (type === 'fill_blanks' ? (card.querySelector('.q-blanks').value.split('\n').find(l => l.trim()) || '').replace(BLANK_IN_TEXT, ' ＿＿ ') : '');
      const summary = card.querySelector('.qcard-summary');
      setHtml(summary, formatQuestionText.inline(firstLine.replace(/^\s*([-•]|\d+[.)])\s+/, '')) || 'No text yet');
      summary.classList.toggle('is-empty', !firstLine);
      const p = num(card.querySelector('.q-points').value) ?? 0;
      if (!info) points += p;
      setText(card.querySelector('.qcard-points'), info || inPool ? '' : `${pts(p)} pt`);
      const images = cardImageIds(card).length;
      const issue = firstLine || images ? cardProblems(card).find(p => p[2])?.[2] : '';
      if (issue) attention++;
      const apart = inPool ? card.querySelector('.q-apart').value : '';
      const linked = apart ? (links.get(apart) || 1) - 1 : 0;
      setHtml(card.querySelector('.qcard-badges'), (issue ? `<span class="qcard-badge is-warn" title="To fix before saving">${x(issue)}</span>` : '') + partBadge(card) + (images
        ? `<span class="qcard-badge" title="${images} image${images === 1 ? '' : 's'}"><i class="fa-regular fa-image" aria-hidden="true"></i>${images}</span>` : '')
        + (linked ? `<button type="button" class="qcard-badge is-link" data-qc="show-link" style="--link-hue:${hashOf(apart) % 360}" title="Linked with ${linked} other${linked === 1 ? '' : 's'}: a student gets one of them at most. Show them together"><i class="fa-solid fa-link" aria-hidden="true"></i>${linked + 1}</button>` : ''));
      const unlink = card.querySelector('[data-qc="unlink"]');
      if (unlink) unlink.hidden = !linked;
      card.querySelector('[data-qc="up"]').disabled = i === 0;
      card.querySelector('[data-qc="down"]').disabled = i === cards.length - 1;
      if (type === 'multiple_select') renderOptions(card);
    });
    document.getElementById('qe-empty').hidden = inPool || cards.length > 0;
    if (inPool) refreshPoolGroups(attention);
    else document.getElementById('qe-summary').textContent = cards.length
      ? `${n} question${n === 1 ? '' : 's'}, ${pts(points)} point${points === 1 ? '' : 's'}${infos ? `, ${infos} information` : ''}${attention ? `, ${attention} to fix` : ''}`
      : 'No questions yet';
    const collapse = document.querySelector('[data-qe="collapse"]');
    if (collapse) {
      collapse.disabled = cards.length < 2;
      const open = cards.length && cards.some(c => c.classList.contains('is-collapsed'));
      const label = open ? 'Open all' : 'Fold all';
      if (collapse.dataset.label !== label) {
        collapse.dataset.label = label;
        collapse.title = label;
        collapse.innerHTML = `<i class="fa-solid ${open ? 'fa-up-right-and-down-left-from-center' : 'fa-down-left-and-up-right-to-center'}" aria-hidden="true"></i>${label}`;
      }
    }
    updateQuestionSelection();
  }

  // Each card opens and folds on its own: the others stay as they are. settle (a card the user
  // opened or folded): the page then keeps the card in view (settleCard).
  function setCollapsed(card, collapsed, settle = false) {
    if (card.classList.contains('is-collapsed') === collapsed) return;
    card.classList.toggle('is-collapsed', collapsed);
    card.querySelector('.qcard-toggle').setAttribute('aria-expanded', String(!collapsed));
    if (!collapsed) EX.lastOpened = card;
    if (settle) settleCard(card, !collapsed);
  }

  // The page after a card opened or folded: the card's head just under the floating bar, when it
  // would otherwise be out of sight (opened: also when it runs below the screen; folded from
  // inside a long card: its head, not wherever the page landed). A card that fits where it is
  // moves nothing.
  function settleCard(card, opened) {
    requestAnimationFrame(() => {
      if (!card.isConnected) return;
      const bar = document.querySelector('.section-topbar');
      const top = 66 + (bar?.offsetHeight || 0) + 8;
      const box = card.getBoundingClientRect();
      const hidden = box.top < top || box.top > innerHeight - 80;
      const runsOff = opened && box.bottom > innerHeight && box.top > top + 4;
      if (!hidden && !runsOff) return;
      window.scrollTo({ top: Math.max(0, scrollY + box.top - top), behavior: opened && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
    });
  }

  // A new question goes after the card opened last (or at the end), opened, with its text focused.
  // In the pool: at the end of the module given (its own Add question), else after the open
  // question, else at the end of the first module. A pool item draws 5 to begin with (or the
  // pool's whole size, when smaller).
  function addQuestion(type, after = EX.lastOpened?.isConnected && !EX.lastOpened.classList.contains('is-collapsed') ? EX.lastOpened : null, module = undefined) {
    const card = type === 'pool' ? poolItemCard({ count: Math.min(5, Math.max(1, poolMost({}))), points: 1 })
      : questionCard({ type, points: type === 'text_only' ? undefined : 1 });
    if (EX.view === 'pool') {
      const list = module != null ? groupList(module) : after?.closest('.pool-group-list') || document.querySelector('#qe-list .pool-group-list');
      if (after && module == null && after.parentElement === list) after.after(card); else list.appendChild(card);
      syncCardModule(card);
    } else if (after) after.after(card);
    else document.getElementById('qe-list').appendChild(card);
    setCollapsed(card, false);
    refreshQuestions();
    revealPoolCard(card);
    markDirty();
    settleCard(card, true);
    setTimeout(() => card.querySelector(type === 'pool' ? '.q-pool-count' : '.q-prompt')?.focus({ preventScroll: true }), 250);
    return card;
  }

  // Add question: its menu of types opens under the button, inside the bar (so it floats with
  // it), kept within the bar's width. The arrow keys move through it as through its grid.
  // In the pool, a module's own Add question opens it at the module's foot (anchor), for that module.
  function toggleAddMenu(open, anchor = null) {
    const menu = document.getElementById('qe-add-menu');
    const top = document.querySelector('.qe-topbar [data-qe="add-menu"]');
    if (!menu || !top) return;
    const button = anchor || EX.addAnchor || top;
    const show = open === undefined ? menu.hidden || button !== EX.addAnchor : open;
    document.querySelectorAll('[data-qe="add-menu"]').forEach(b => b.setAttribute('aria-expanded', String(show && b === button)));
    menu.hidden = !show;
    if (!show) { EX.addAnchor = null; return; }
    EX.addAnchor = button;
    const holder = button === top ? top.closest('.qe-topbar') : button.parentElement;
    if (menu.parentElement !== holder) holder.appendChild(menu);
    const bar = menu.offsetParent || menu.parentElement;
    const barBox = bar.getBoundingClientRect(), box = button.getBoundingClientRect();
    menu.style.top = `${Math.round(box.bottom - barBox.top + 6)}px`;
    menu.style.left = `${Math.round(Math.max(0, Math.min(box.left - barBox.left, barBox.width - menu.offsetWidth)))}px`;
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
  document.addEventListener('click', e => { if (!e.target.closest?.('#qe-add-menu, [data-qe="add-menu"]')) toggleAddMenu(false); });
  document.addEventListener('keydown', e => {
    const menu = document.getElementById('qe-add-menu');
    if (!menu || menu.hidden) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      toggleAddMenu(false);
      return document.querySelector('[data-qe="add-menu"]')?.focus();
    }
    const items = [...menu.querySelectorAll('button')];
    const at = items.indexOf(document.activeElement);
    // The arrow keys move to the nearest item that way, as the items lie on screen.
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (!dir || at < 0) return;
    e.preventDefault();
    const from = items[at].getBoundingClientRect();
    const mid = r => [r.left + r.width / 2, r.top + r.height / 2];
    const [fx, fy] = mid(from);
    const next = items.map(item => [item, mid(item.getBoundingClientRect())])
      .filter(([item, [x2, y2]]) => item !== items[at] && (dir[0] ? (x2 - fx) * dir[0] > 4 : (y2 - fy) * dir[1] > 4))
      .sort((a, b) => (Math.abs(a[1][0] - fx) * (dir[0] ? 1 : 3) + Math.abs(a[1][1] - fy) * (dir[1] ? 1 : 3))
        - (Math.abs(b[1][0] - fx) * (dir[0] ? 1 : 3) + Math.abs(b[1][1] - fy) * (dir[1] ? 1 : 3)))[0];
    next?.[0].focus();
  }, true);

  async function onQuestionsClick(e) {
    if (!inQuestionEditor()) return;
    const nav = e.target.closest('[data-exam-nav]');
    if (nav) return onExamNav(nav);
    const add = e.target.closest('[data-qe-add]');
    if (add) {
      const module = EX.addAnchor?.dataset.module;
      toggleAddMenu(false);
      return addQuestion(add.dataset.qeAdd, undefined, module); // after the open question, else at the end
    }
    const addButton = e.target.closest('[data-qe="add-menu"]');
    if (addButton) return toggleAddMenu(undefined, addButton);
    const poolNav = e.target.closest('[data-pool-fold], [data-pool-page]');
    if (poolNav) return onPoolNav(poolNav);
    const poolFilter = e.target.closest('[data-pool-filter]');
    if (poolFilter) return setPoolFilter({ filter: poolFilter.dataset.poolFilter });
    const poolSet = e.target.closest('[data-pool-set]');
    if (poolSet) return showLinkedSet(poolSet.dataset.poolSet);
    const action = e.target.closest('[data-qe]')?.dataset.qe;
    if (action) return onQuestionsAction(action);
    if (e.target.closest('#qe-select-all')) return selectAllQuestions(e.target.checked);
    const card = e.target.closest('.qcard');
    if (!card) return;
    // Selecting: a click anywhere on a card ticks it, and Shift ticks the cards in between.
    if (isSelecting()) return onSelectClick(card, e);
    if (isPoolCard(card) && onPoolLineSelect(card, e)) return;
    const btn = e.target.closest('[data-qc]');
    if (isPoolCard(card) && btn && await onPoolCardClick(card, btn, e)) return;
    if (!btn) {
      // A click on the header (not its fields or buttons) opens or folds the card.
      if (e.target.closest('.qcard-head') && !e.target.closest('.qcard-grip, select, input, label')) {
        setCollapsed(card, !card.classList.contains('is-collapsed'), true);
        refreshQuestions();
      }
      return;
    }
    switch (btn.dataset.qc) {
      case 'toggle': setCollapsed(card, !card.classList.contains('is-collapsed'), true); break;
      case 'up': card.previousElementSibling?.before(card); break;
      case 'down': card.nextElementSibling?.after(card); break;
      case 'link': onCardLink(card); return;
      case 'duplicate': {
        const copy = makeCard({ ...readCard(card), id: newQuestionId(), apart: undefined });
        card.after(copy);
        setCollapsed(copy, false, true);
        markDirty();
        break;
      }
      case 'delete': {
        const text = card.querySelector('.q-prompt')?.value.trim();
        if (text && !(await confirmDialog('Delete this question?', { title: 'Delete Question', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
        card.remove();
        break;
      }
      case 'add-option': {
        const row = addOption(card.querySelector('.q-options'));
        row.querySelector('.q-opt-text').focus({ preventScroll: true });
        bringIntoView(row, btn);
        break;
      }
      case 'remove-option': {
        const options = card.querySelector('.q-options');
        if (options.children.length <= 2) { toast('A multiple-choice question needs at least two options', 'err'); return; }
        btn.closest('.q-option').remove();
        renderOptions(card);
        break;
      }
      case 'add-other':
      case 'remove-other':
        card.querySelector('.q-allow-other').checked = btn.dataset.qc === 'add-other';
        renderOptions(card);
        markDirty();
        break;
      case 'remove-image': {
        const id = btn.closest('.q-image')?.dataset.imageId;
        setCardImageIds(card, cardImageIds(card).filter(i => i !== id));
        break;
      }
      case 'option-image': {
        card._imageOption = btn.closest('.q-option');
        card.querySelector('.q-opt-image-input').click();
        return;
      }
      case 'remove-option-image': {
        btn.closest('.q-option').querySelector('.q-opt-image').value = '';
        renderOptions(card);
        markDirty();
        break;
      }
      case 'format': applyFormat(FORMATS[btn.dataset.format]?.list ? card.querySelector('.q-prompt') : fieldOf(card), btn.dataset.format); break;
      case 'symbols': toggleSymbols(card, btn); return;
      case 'symbol': insertText(fieldOf(card), btn.dataset.symbol); toggleSymbols(card, null, false); break;
      case 'math-menu': toggleMath(card); return;
      case 'math': insertMath(fieldOf(card), btn.dataset.tex); toggleMath(card, false); break;
      case 'image': card.querySelector('.q-image-input').click(); return;
      case 'add-blank': {
        // The selected answer becomes a blank; without a selection, an empty blank with the
        // cursor inside it for its answer.
        const area = card.querySelector('.q-blanks');
        const chosen = area.value.slice(area.selectionStart, area.selectionEnd);
        const word = chosen.trim();
        if (word && !/\[\[|\]\]/.test(chosen)) {
          const lead = chosen.match(/^\s*/)[0], trail = chosen.match(/\s*$/)[0];
          area.focus();
          insertText(area, `${lead}[[${word}]]${trail}`);
        } else {
          insertText(area, '[[]]');
          area.setSelectionRange(area.selectionStart - 2, area.selectionStart - 2);
        }
        break;
      }
      case 'help': {
        const text = btn.closest('.q-part').querySelector('.q-help-text');
        text.hidden = !text.hidden;
        btn.setAttribute('aria-expanded', String(!text.hidden));
        return;
      }
      case 'show-link': return showLinkedSet(card.querySelector('.q-apart')?.value);
      case 'unlink': unlinkCard(card); return;
      case 'expand-image': {
        setFiguresExpanded(card, !card.querySelector('.q-images').classList.contains('is-expanded'));
        settleCard(btn.closest('.q-image'), false);
        return;
      }
    }
    refreshQuestions();
  }

  // ── Formatting the question's text (js/format-text.js reads the marks) ──
  const FORMATS = {
    bold: { mark: '**', icon: 'fa-bold', title: 'Bold (Ctrl+B)', key: 'b' },
    italic: { mark: '*', icon: 'fa-italic', title: 'Italic (Ctrl+I)', key: 'i' },
    underline: { mark: '__', icon: 'fa-underline', title: 'Underline (Ctrl+U)', key: 'u' },
    sup: { mark: '^', icon: 'fa-superscript', title: 'Superscript, as in m² (no spaces inside)' },
    sub: { mark: '~', icon: 'fa-subscript', title: 'Subscript, as in H₂O (no spaces inside)' },
    code: { mark: '`', icon: 'fa-code', title: 'Code, in a fixed-width font' },
    bullets: { list: /^\s*[-•]\s+/, icon: 'fa-list-ul', title: 'Bulleted list' },
    numbers: { list: /^\s*\d+[.)]\s+/, icon: 'fa-list-ol', title: 'Numbered list' },
  };
  const SYMBOLS = ['°', '±', '×', '÷', '≈', '≠', '≤', '≥', '√', '∞', '²', '³', '½', 'π', 'Δ', 'Σ', 'Ω', 'α', 'β', 'γ', 'δ', 'ε',
    'θ', 'λ', 'μ', 'ρ', 'σ', 'τ', 'φ', 'ω', '∠', '⊥', '∥', '∫', '∂', '→', '⇒', '↔'];
  // Maths and chemistry (js/format-text.js draws them with KaTeX): ready-made formulas to change.
  // $…$ stays in the line; $$…$$ is set apart, on a line of its own in a question's text.
  const MATH_TEMPLATES = [
    ['Formula', '$x^2 + y^2 = r^2$'],
    ['Formula on its own line', '$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$'],
    ['Fraction', '$\\frac{a}{b}$'],
    ['Root', '$\\sqrt{x}$'],
    ['Power and index', '$x_{1}^{2}$'],
    ['Matrix', '$$\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}$$'],
    ['Determinant', '$$\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}$$'],
    ['System of equations', '$$\\begin{cases} 2x + y = 5 \\\\ x - y = 1 \\end{cases}$$'],
    ['Vector', '$\\vec{F} = m\\vec{a}$'],
    ['Integral', '$\\int_{a}^{b} f(x)\\,dx$'],
    ['Sum', '$\\sum_{i=1}^{n} x_i$'],
    ['Limit', '$\\lim_{x \\to 0} f(x)$'],
    ['Chemical formula', '$\\ce{H2SO4}$'],
    ['Chemical reaction', '$\\ce{2H2 + O2 -> 2H2O}$'],
    ['Equilibrium', '$\\ce{N2 + 3H2 <=> 2NH3}$'],
    ['Ion', '$\\ce{SO4^2-}$'],
  ];

  // The toolbar above a question's text: formats, symbols, an image.
  function toolbarHtml() {
    const tool = (id, f) => `<button type="button" class="btn-secondary q-tool" data-qc="format" data-format="${id}" title="${x(f.title)}" aria-label="${x(f.title)}"><i class="fa-solid ${f.icon}" aria-hidden="true"></i></button>`;
    const group = ids => `<span class="q-tool-group">${ids.map(id => tool(id, FORMATS[id])).join('')}</span>`;
    return `<span class="q-tools" role="toolbar" aria-label="Formatting">
      ${group(['bold', 'italic', 'underline'])}${group(['sup', 'sub', 'code'])}${group(['bullets', 'numbers'])}
      <span class="q-tool-group q-symbols-wrap">
        <button type="button" class="btn-secondary q-tool" data-qc="symbols" title="Insert a symbol" aria-label="Insert a symbol" aria-expanded="false">Ω</button>
        <span class="q-symbols" role="group" aria-label="Symbols" hidden>${SYMBOLS.map(s => `<button type="button" class="q-symbol" data-qc="symbol" data-symbol="${s}" aria-label="${s}">${s}</button>`).join('')}</span>
      </span>
      <span class="q-tool-group q-math-wrap">
        <button type="button" class="btn-secondary q-tool q-tool-wide" data-qc="math-menu" title="Maths and chemistry" aria-expanded="false"><span class="q-tool-sigma" aria-hidden="true">∑</span><span>Math</span></button>
        <span class="q-math" role="group" aria-label="Maths and chemistry" hidden></span>
      </span>
      <button type="button" class="btn-secondary q-tool q-tool-wide" data-qc="image" title="Add an image (or paste or drop one)"><i class="fa-regular fa-image" aria-hidden="true"></i><span>Image</span></button>
    </span>`;
  }

  // A mark around the selection, or off again; with nothing selected, a word to type over.
  // A list: the selected lines become one, or plain again.
  function applyFormat(area, id) {
    const f = FORMATS[id];
    if (!f) return;
    const value = area.value;
    let start = area.selectionStart, end = area.selectionEnd;
    area.focus();
    if (f.list) {
      start = value.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = value.indexOf('\n', end > start && value[end - 1] === '\n' ? end - 1 : end);
      end = lineEnd < 0 ? value.length : lineEnd;
      const lines = value.slice(start, end).split('\n');
      const on = lines.some(l => l.trim()) && lines.every(l => f.list.test(l) || !l.trim());
      let n = 0;
      const next = lines.map(l => {
        if (!l.trim()) return l;
        const text = l.replace(/^\s*([-•]|\d+[.)])\s+/, '');
        return on ? text : `${id === 'bullets' ? '-' : `${++n}.`} ${text}`;
      });
      area.setRangeText(next.join('\n'), start, end, 'select');
    } else {
      const m = f.mark, chosen = value.slice(start, end);
      const wrapped = chosen.length > 2 * m.length && chosen.startsWith(m) && chosen.endsWith(m);
      const around = chosen && value.slice(start - m.length, start) === m && value.slice(end, end + m.length) === m
        && (m !== '*' || (value[start - 2] !== '*' && value[end + 1] !== '*'));
      if (wrapped) area.setRangeText(chosen.slice(m.length, -m.length), start, end, 'select');
      else if (around) area.setRangeText(chosen, start - m.length, end + m.length, 'select');
      else {
        const inner = chosen || 'text';
        area.setRangeText(`${m}${inner}${m}`, start, end, 'end');
        area.setSelectionRange(start + m.length, start + m.length + inner.length);
      }
    }
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function insertText(area, text) {
    area.focus();
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // The field the toolbar writes in: the question's text, an option or the model answer, the
  // one last written in.
  const TOOL_FIELDS = '.q-prompt, .q-opt-text, .q-model, .q-blanks';
  const fieldOf = card => (card._field?.isConnected && card.contains(card._field) ? card._field : card.querySelector('.q-prompt'));
  document.addEventListener('focusin', e => {
    const field = e.target.closest?.(TOOL_FIELDS);
    const card = field?.closest('.qcard');
    if (card) card._field = field;
  });

  // A formula: in a question's text (or model answer), one set apart goes on a line of its own;
  // in an option, it stays in the line. The part to change first is selected.
  function insertMath(area, tex) {
    if (!area || !tex) return;
    let text = tex;
    if (area.tagName === 'TEXTAREA' && tex.startsWith('$$')) {
      const before = area.value.slice(0, area.selectionStart), after = area.value.slice(area.selectionEnd);
      if (before && !before.endsWith('\n')) text = `\n${text}`;
      if (!after.startsWith('\n')) text = `${text}\n`;
    }
    insertText(area, text);
  }

  // The Math menu: each formula as it shows, with its name; KaTeX loads when it first opens.
  function toggleMath(card, open) {
    document.querySelectorAll('.q-math:not([hidden])').forEach(menu => {
      if (menu.closest('.qcard') !== card) { menu.hidden = true; menu.previousElementSibling?.setAttribute('aria-expanded', 'false'); }
    });
    const menu = card?.querySelector('.q-math');
    if (!menu) return;
    menu.hidden = open === undefined ? !menu.hidden : !open;
    card.querySelector('[data-qc="math-menu"]').setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden && !menu.childElementCount) {
      formatQuestionText.loadMath?.();
      menu.innerHTML = MATH_TEMPLATES.map(([label, tex]) => `<button type="button" class="q-math-item" data-qc="math" data-tex="${x(tex)}" title="${x(tex)}">
        <span class="q-math-label">${x(label)}</span><span class="q-math-shows">${formatQuestionText.inline(tex)}</span></button>`).join('')
        + '<p class="q-math-hint">Or write your own in LaTeX between $ signs: $…$ in the line, $$…$$ set apart, \\ce{…} for chemistry. Shows as, under the field, is how students see it.</p>';
    }
  }
  document.addEventListener('click', e => { if (!e.target.closest?.('.q-math-wrap')) toggleMath(null); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.querySelector('.q-math:not([hidden])')) { e.stopPropagation(); toggleMath(null); }
  }, true);

  // The symbols under Ω: opened and closed by it, closed by a symbol, a click elsewhere or Escape.
  function toggleSymbols(card, btn, open) {
    document.querySelectorAll('.q-symbols:not([hidden])').forEach(list => {
      if (list.closest('.qcard') !== card) { list.hidden = true; list.previousElementSibling?.setAttribute('aria-expanded', 'false'); }
    });
    const list = card?.querySelector('.q-symbols');
    if (!list) return;
    list.hidden = open === undefined ? !list.hidden : !open;
    card.querySelector('[data-qc="symbols"]').setAttribute('aria-expanded', String(!list.hidden));
  }
  document.addEventListener('click', e => { if (!e.target.closest?.('.q-symbols-wrap')) toggleSymbols(null); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.querySelector('.q-symbols:not([hidden])')) { e.stopPropagation(); toggleSymbols(null); }
  }, true);
  // A press on the toolbar keeps the text's focus and selection.
  document.addEventListener('mousedown', e => { if (e.target.closest?.('.q-tool[data-qc="format"], .q-symbol, .q-math-item, .q-tool[data-qc="symbols"], .q-tool[data-qc="math-menu"], .q-add-blank')) e.preventDefault(); });

  // "Shows as": how formatted text will look, under it while it has marks. The line with blanks
  // always, with each blank's answer in its box.
  function renderShowsAs(card) {
    for (const [field, box] of [['.q-prompt', '.q-shows-as:not(.q-model-shows):not(.q-blanks-shows)'], ['.q-model', '.q-model-shows']]) {
      const text = card.querySelector(field)?.value || '', el = card.querySelector(box);
      if (!el) continue;
      el.hidden = !formatQuestionText.hasMarks(text);
      if (!el.hidden) el.querySelector('.q-shows-as-text').innerHTML = formatQuestionText(text);
    }
    const blanks = card.querySelector('.q-blanks-shows');
    if (!blanks) return;
    const text = card.dataset.type === 'fill_blanks' ? card.querySelector('.q-blanks').value : '';
    blanks.hidden = !text.trim();
    if (blanks.hidden) return;
    const { template, answers } = parseBlanks(text);
    setHtml(blanks.querySelector('.q-shows-as-text'), `<div class="qb-text">${formatQuestionText.blanks(template, i => `<span class="qb-box is-key${answers[i]?.length ? '' : ' is-open'}" title="${x(answers[i]?.length ? answers[i].join(' or ') : 'Graded by hand')}">${x(answers[i]?.[0] || '?')}</span>`)}</div>`
      + (blankInMath(text) ? '<p class="q-blanks-warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>A blank is inside $…$: move it out, or it shows as text.</p>' : ''));
  }
  // An option's "Shows as", under it, while it has marks or maths.
  function renderOptionShows(row) {
    const text = row.querySelector('.q-opt-text')?.value || '', box = row.querySelector('.q-opt-shows');
    if (!box) return;
    box.hidden = !formatQuestionText.hasMarks(text);
    setHtml(box, box.hidden ? '' : `<span class="q-shows-as-label">Shows as</span><span class="q-opt-shows-text">${formatQuestionText.inline(text)}</span>`);
  }

  function addOption(options, after = null, text = '') {
    const holder = document.createElement('div');
    holder.innerHTML = optionRowHtml(text);
    const row = holder.firstElementChild;
    if (after) after.after(row); else options.appendChild(row);
    const card = options.closest('.qcard');
    if (card) renderOptions(card);
    return row;
  }

  function onQuestionsChange(e) {
    if (!inQuestionEditor()) return;
    if (e.target.id === 'pool-kind') return setPoolFilter({ kind: e.target.value });
    const card = e.target.closest('.qcard');
    if (!card) return;
    if (isPoolCard(card)) { onPoolCardChange(card, e.target); return; }
    // Fill the width: the figures' size (image_size 'full', else the shape decides), shown at once.
    if (e.target.matches('.q-image-fill')) {
      card.querySelector('.q-image-size').value = e.target.checked ? 'full' : 'medium';
      const img = card.querySelector('.q-images img');
      if (img) window.examFigureShape(img);
      markDirty();
      return;
    }
    // The pool: another module moves the question there.
    if (e.target.matches('.q-module')) {
      const list = groupList(e.target.value);
      if (list && card.parentElement !== list) {
        list.appendChild(card);
        refreshQuestions();
        revealPoolCard(card);
        bringIntoView(card);
      }
      refreshQuestions();
    }
    if (e.target.matches('.q-type')) { applyCardType(card, e.target.value); refreshQuestions(); }
    if (e.target.matches('.q-opt-correct')) { e.target.closest('.q-option').classList.toggle('is-correct', e.target.checked); refreshQuestions(); }
    if (e.target.matches('.q-tf-value')) refreshQuestions();
    if (e.target.matches('.q-allowed')) {
      const custom = card.querySelector('.q-allowed-custom');
      custom.hidden = e.target.value !== 'custom';
      if (!custom.hidden) custom.querySelector('input').focus();
      refreshQuestions();
    }
    if (e.target.matches('.q-image-input')) {
      const files = [...e.target.files];
      e.target.value = ''; // the same file can be chosen again, and the tab's draft check ignores it
      if (files.length) addCardImages(card, files);
    }
    if (e.target.matches('.q-opt-image-input')) {
      const file = e.target.files[0];
      e.target.value = '';
      if (file && card._imageOption) addOptionImage(card, card._imageOption, file);
    }
  }

  // An image for an option; an option with no text yet is named after its place ("Figure 2").
  async function addOptionImage(card, row, file) {
    if (!/^image\//.test(file.type)) { toast('Choose an image: PNG, JPEG or WebP', 'err'); return; }
    row.classList.add('is-adding');
    try {
      row.querySelector('.q-opt-image').value = await saveImage(file);
      const text = row.querySelector('.q-opt-text');
      if (!text.value.trim()) text.value = `Figure ${[...card.querySelectorAll('.q-option')].indexOf(row) + 1}`;
      renderOptions(card);
      markDirty();
      refreshQuestions();
    } catch (error) {
      toast(`Could not add ${file.name || 'the image'}: ${error.message}`, 'err');
    } finally {
      row.classList.remove('is-adding');
    }
  }

  let _refreshFrame = 0;
  function refreshSoon() {
    if (!_refreshFrame) _refreshFrame = requestAnimationFrame(() => { _refreshFrame = 0; if (inQuestionEditor()) refreshQuestions(); });
  }
  function onQuestionsInput(e) {
    if (!inQuestionEditor()) return;
    if (e.target.matches('.pool-search')) {
      EX.poolQuery = e.target.value.trim().toLowerCase();
      EX.poolSet = null;
      return pagePool({ refilter: true });
    }
    if (e.target.matches('.q-prompt, .q-points, .q-opt-text, .q-answer, .q-blanks, .q-allowed-chars')) refreshSoon();
    if (e.target.matches('.q-prompt, .q-model, .q-blanks')) renderShowsAs(e.target.closest('.qcard'));
    if (e.target.matches('.q-opt-text')) renderOptionShows(e.target.closest('.q-option'));
    e.target.classList.remove('field-error');
  }

  // Ctrl/Cmd+B, I or U in a question's text or explanation: bold, italic, underline. In an
  // option: Enter adds the next one, Backspace on an empty one removes it.
  function onQuestionsKeydown(e) {
    const format = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
      && Object.keys(FORMATS).find(id => FORMATS[id].key === e.key.toLowerCase());
    if (format && e.target.matches?.('.q-prompt, .q-explanation')) {
      e.preventDefault();
      applyFormat(e.target, format);
      return;
    }
    if (!e.target.matches?.('.q-opt-text')) return;
    const row = e.target.closest('.q-option');
    if (e.key === 'Enter') {
      e.preventDefault();
      const next = addOption(row.parentElement, row);
      next.querySelector('.q-opt-text').focus({ preventScroll: true });
      bringIntoView(next);
    } else if (e.key === 'Backspace' && !e.target.value && row.parentElement.children.length > 2) {
      e.preventDefault();
      const prev = row.previousElementSibling || row.nextElementSibling;
      row.remove();
      prev?.querySelector('.q-opt-text').focus();
    }
  }

  // A pasted image (a screenshot) goes to the question it is pasted in; text copied from Word
  // or Excel, which brings a picture of itself along, stays text. Pasting several lines into
  // an option makes one option per line ("a) ", "1. ", "- " dropped).
  function onQuestionsPaste(e) {
    const card = e.target.closest?.('.qcard');
    const images = imageFilesOf(e.clipboardData);
    if (card && images.length && !(e.clipboardData.getData('text/plain') || '').trim()) {
      e.preventDefault();
      addCardImages(card, images);
      return;
    }
    if (!e.target.matches?.('.q-opt-text')) return;
    const text = e.clipboardData?.getData('text') || '';
    const parts = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.replace(/^(?:\(?[a-zA-Z]\)|[a-zA-Z][.)]|\d+[.)]|[-•*])\s+/, ''));
    if (parts.length < 2) return;
    e.preventDefault();
    const row = e.target.closest('.q-option');
    e.target.value = parts[0];
    let last = row;
    for (const part of parts.slice(1)) {
      const next = last.nextElementSibling;
      if (next && !next.querySelector('.q-opt-text').value) { next.querySelector('.q-opt-text').value = part; last = next; }
      else last = addOption(row.parentElement, last, part);
    }
    refreshQuestions();
  }

  async function onQuestionsAction(action) {
    const exam = examById(EX.examId);
    if (action === 'back') {
      if (!(await confirmLeaveIfDirty())) return;
      return reloadExams();
    }
    if (action === 'pool') {
      if (!(await confirmLeaveIfDirty())) return;
      lockHeight(document.getElementById('section-body'));
      EX.view = 'list';
      return showPool();
    }
    if (action === 'pool-link-cancel') { EX.linking = null; return refreshQuestions(); }
    if (action === 'pool-show-all') return clearPoolFilters();
    if (action === 'pool-open-all' || action === 'pool-fold-all') {
      document.querySelectorAll('#qe-list .pool-group').forEach(group => (group.classList.contains('is-searching')
        ? setSearchFolded(group, action === 'pool-fold-all') : setGroupFolded(group, action === 'pool-fold-all')));
      return;
    }
    if (action === 'pool-add-module') return addPoolModule();
    if (action === 'pool-unlink') return unlinkCard(questionCards().find(c => c.dataset.qid === EX.linking?.id));
    if (EX.view === 'pool' && action === 'export') { await loadPoolImages(); return exportQuestions({ label: 'Question pool', file: 'Question Pool' }, collectQuestionCards({ strict: false })); }
    if (EX.view === 'pool' && action === 'import') return openImport(null);
    if (action === 'grades' || action === 'stats') {
      if (!(await confirmLeaveIfDirty())) return;
      return switchExamView(action === 'stats' ? 'stats' : 'submissions', exam.id);
    }
    if (action === 'collapse') {
      const cards = questionCards();
      const open = cards.some(c => c.classList.contains('is-collapsed'));
      cards.forEach(c => setCollapsed(c, !open));
      return refreshQuestions();
    }
    if (action.startsWith('select')) return onSelectAction(action);
    if (action === 'settings') {
      if (!(await confirmLeaveIfDirty())) return;
      return showExamSettings(exam, { from: 'questions' });
    }
    if (action === 'preview') return tryAsStudent(exam, collectQuestionCards({ strict: false }));
    if (action === 'export') { await loadImages(exam); return exportQuestions(exam, collectQuestionCards({ strict: false })); }
    if (action === 'import') return openImport(exam);
    if (action === 'split-points') return splitPoints();
    if (action === 'paper') {
      if (!(await confirmLeaveIfDirty())) return;
      return openPaperDialog(examById(exam.id) || exam);
    }
  }

  // ── Select: several questions at once ──
  // Select turns the bar into a selection bar and folds the cards into a list: a click
  // anywhere on a card ticks it, Shift+click ticks the cards in between, Ctrl+A ticks them
  // all and Esc (or Done) ends it, opening again the cards that were open. Cards don't move
  // or open meanwhile. The bar's points, Duplicate and Delete act on the ticked ones.
  const selectedCards = () => questionCards().filter(c => c.querySelector('.qcard-select-box')?.checked);
  const isSelecting = () => !!document.querySelector('.qe-topbar.is-selecting');
  function setSelecting(on) {
    const bar = document.querySelector('.qe-topbar'), list = document.getElementById('qe-list');
    if (!bar || !list || isSelecting() === on) return;
    toggleAddMenu(false);
    if (typeof closeRowMenus === 'function') closeRowMenus();
    const cards = questionCards();
    if (on) {
      EX.openBeforeSelect = cards.filter(c => !c.classList.contains('is-collapsed'));
      cards.forEach(c => setCollapsed(c, true));
    } else {
      cards.forEach(c => { c.querySelector('.qcard-select-box').checked = false; });
      (EX.openBeforeSelect || []).filter(c => c.isConnected).forEach(c => setCollapsed(c, false));
      EX.openBeforeSelect = null;
    }
    EX.selectAnchor = null;
    bar.classList.toggle('is-selecting', on);
    list.classList.toggle('is-selecting', on);
    EX.sortable?.option('disabled', on);
    refreshQuestions();
    document.querySelector(on ? '#qe-select-all' : '[data-qe="select"]')?.focus({ preventScroll: true });
  }
  function updateQuestionSelection() {
    const count = document.getElementById('qe-select-count');
    if (!count) return;
    const cards = questionCards(), chosen = selectedCards();
    cards.forEach(card => card.classList.toggle('is-selected', !!card.querySelector('.qcard-select-box')?.checked));
    count.textContent = `${chosen.length} of ${cards.length} selected`;
    const all = document.getElementById('qe-select-all');
    all.checked = cards.length > 0 && chosen.length === cards.length;
    all.indeterminate = chosen.length > 0 && chosen.length < cards.length;
    document.querySelectorAll('[data-qe="select-points"], [data-qe="select-duplicate"], [data-qe="select-delete"], #qe-select-points').forEach(b => { b.disabled = !chosen.length; });
  }
  function selectAllQuestions(on) {
    questionCards().forEach(c => { c.querySelector('.qcard-select-box').checked = on; });
    EX.selectAnchor = null;
    updateQuestionSelection();
  }
  function onSelectClick(card, e) {
    const box = card.querySelector('.qcard-select-box');
    if (e.target.closest('.qcard-select') && e.target !== box) return; // its label passes the click on to the box
    if (e.target !== box) box.checked = !box.checked;
    const anchor = EX.selectAnchor;
    if (e.shiftKey && anchor?.isConnected && anchor !== card) {
      const cards = questionCards(), a = cards.indexOf(anchor), b = cards.indexOf(card);
      cards.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(c => { c.querySelector('.qcard-select-box').checked = box.checked; });
    }
    EX.selectAnchor = card;
    updateQuestionSelection();
  }
  document.addEventListener('keydown', e => {
    if (!inQuestionEditor() || !isSelecting() || Dialogs.top()) return;
    if (document.querySelector('.row-menu-list:not([hidden])')) return;
    const typing = e.target.matches?.('input:not([type=checkbox]), textarea, select, [contenteditable="true"]');
    if (e.key === 'Escape') { e.preventDefault(); setSelecting(false); }
    else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a' && !typing) { e.preventDefault(); selectAllQuestions(true); }
    else if (e.key === 'Enter' && e.target.id === 'qe-select-points') { e.preventDefault(); onSelectAction('select-points'); }
  });

  async function onSelectAction(action) {
    const chosen = selectedCards();
    if (action === 'select') return setSelecting(true);
    if (action === 'select-done') return setSelecting(false);
    if (!chosen.length) return;
    if (action === 'select-points') {
      const input = document.getElementById('qe-select-points');
      const points = num(input.value);
      if (points == null || points < 0) { input.classList.add('field-error'); input.focus(); return toast('Type the points: 0 or more', 'err'); }
      input.classList.remove('field-error');
      const questions = chosen.filter(c => c.dataset.type !== 'text_only');
      if (!questions.length) return toast('Information has no points', 'err');
      questions.forEach(c => { c.querySelector('.q-points').value = points; });
      markDirty();
      refreshQuestions();
      return toast(`${questions.length} question${questions.length === 1 ? '' : 's'}: ${pts(points)} point${points === 1 ? '' : 's'} each`, 'ok');
    }
    if (action === 'select-duplicate') {
      let last = chosen[chosen.length - 1];
      for (const card of chosen) {
        const copy = makeCard({ ...readCard(card), id: newQuestionId(), apart: undefined }, { collapsed: true });
        last.after(copy);
        if (EX.view === 'pool') syncCardModule(copy);
        last = copy;
      }
      markDirty();
      refreshQuestions();
      return toast(`Duplicated ${chosen.length}: the copies are after the last one selected`, 'ok');
    }
    if (action === 'select-delete') {
      if (!(await confirmDialog(`Delete ${chosen.length === 1 ? 'this question' : `these ${chosen.length} questions`}?`,
        { title: chosen.length === 1 ? 'Delete Question' : 'Delete Questions', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
      chosen.forEach(card => card.remove());
      markDirty();
      if (!questionCards().length) setSelecting(false);
      refreshQuestions();
    }
  }

  // Share 100 points evenly (the ⋯ menu): every question gets the same, in hundredths; when
  // 100 doesn't divide evenly, the last few get a hundredth more, so the total is exactly 100.
  // A pool item counts as the questions it draws, each with the same points: the hundredths
  // left over go to questions of the exam's own, and are dropped when it has too few.
  async function splitPoints() {
    const cards = questionCards().filter(c => c.dataset.type !== 'text_only');
    const countOf = c => (isPoolCard(c) ? poolItemOf(c).count : 1);
    const n = cards.reduce((sum, c) => sum + countOf(c), 0);
    if (!n) return toast('Add a question first', 'err');
    const base = Math.floor(10000 / n);
    let extra = 10000 - base * n;
    const singles = cards.filter(c => !isPoolCard(c));
    const plus = new Set(singles.slice(Math.max(0, singles.length - extra)));
    extra = plus.size;
    const each = new Map(cards.map(c => [c, (base + (plus.has(c) ? 1 : 0)) / 100]));
    const total = (base * n + extra) / 100;
    const low = base / 100, high = (base + 1) / 100;
    const what = n === 1 ? 'The question gets 100 points.'
      : !extra ? `Each of the ${n} questions gets ${pts(low)} points, ${pts(total)} in all.`
        : `Each of the ${n} questions gets ${pts(low)} points, and the last ${extra === 1 ? 'one' : extra} ${pts(high)}, so they add up to ${pts(total)}.`;
    if (!(await confirmDialog(`${what} Their points now are replaced.`, { title: 'Share Points Evenly', okLabel: 'Share', okIcon: 'fa-scale-balanced' }))) return;
    cards.forEach(c => { c.querySelector('.q-points').value = each.get(c); });
    markDirty();
    refreshQuestions();
    toast(`${pts(total)} points shared between ${n} question${n === 1 ? '' : 's'}`, 'ok');
  }

  // A card's question as stored (only its type's fields).
  function readCard(card) {
    if (isPoolCard(card)) return poolItemOf(card);
    const get = sel => card.querySelector(sel);
    const type = card.dataset.type;
    const q = { id: card.dataset.qid, type, prompt: get('.q-prompt').value.trim() };
    // A pool question: its module (where it is) and its link, without points.
    const pool = card.classList.contains('is-pool-question');
    if (pool) {
      q.module = card.closest('.pool-group')?.dataset.module ?? get('.q-module')?.value ?? '';
      const apart = get('.q-apart').value;
      if (apart && ((_collectLinks ? _collectLinks.get(apart) : linkedCards(card).length + 1) || 0) > 1) q.apart = apart;
    }
    const images = cardImageIds(card);
    if (images.length) {
      q.images = images;
      const size = get('.q-image-size').value;
      if (size && size !== 'medium') q.image_size = size;
    }
    if (type !== 'text_only') {
      if (!pool) q.points = num(get('.q-points').value) ?? 0;
      const explanation = get('.q-explanation').value.trim();
      if (explanation) q.explanation = explanation;
    }
    if (type === 'multiple_select') {
      const rows = [...card.querySelectorAll('.q-option')].map(r => ({ text: r.querySelector('.q-opt-text').value.trim(),
        correct: r.querySelector('.q-opt-correct').checked, image: r.querySelector('.q-opt-image').value || null })).filter(r => r.text);
      q.options = rows.map(r => r.text);
      q.correct_answers = rows.filter(r => r.correct).map(r => r.text);
      if (rows.some(r => r.image)) q.option_images = rows.map(r => r.image);
      if (card.querySelector('.q-allow-other')?.checked) q.allow_other = true;
    } else if (type === 'true_false') {
      const chosen = card.querySelector('.q-tf-value:checked')?.value;
      if (chosen) q.answer = chosen === 'true';
    } else if (type === 'short_answer') {
      const accepted = lines(get('.q-accepted').value);
      if (accepted.length) q.accepted_answers = accepted;
    } else if (type === 'numeric') {
      q.answer = readNumber(get('.q-answer').value);
      const tolerance = num(get('.q-tolerance').value);
      if (tolerance) q.tolerance = Math.abs(tolerance);
      const unit = get('.q-unit').value.trim();
      if (unit) q.unit = unit;
    } else if (type === 'fill_blanks') {
      // The line as students get it (empty blanks), and each blank's answers apart.
      const { template, answers } = parseBlanks(get('.q-blanks').value.replace(/\s+$/, ''));
      q.template = template;
      q.answer = answers;
    } else if (type === 'long_answer') {
      const model = get('.q-model').value.trim();
      if (model) q.answer = model;
      const content = get('.q-content').value;
      if (content.trim()) q.content = content;
    } else if (type === 'code') {
      q.language = get('.q-language').value;
      const code = get('.q-code').value;
      if (code.trim()) q.content = code;
    } else if (type === 'attachment') {
      const types = get('.q-file-types').value.split(/[,\s]+/).map(t => t.trim()).filter(Boolean).map(t => t.startsWith('.') ? t : `.${t}`);
      if (types.length) q.allowed_types = types;
      const size = num(get('.q-file-size').value);
      if (size) q.max_size_mb = Math.round(size);
    }
    // What students may type in the answer.
    if (ALLOWS.includes(type)) {
      const allowed = get('.q-allowed').value;
      if (ALLOWED_CHARS[allowed] && allowed) {
        q.allowed = allowed;
        if (allowed === 'custom') q.allowed_chars = [...new Set(get('.q-allowed-chars').value)].join('');
      }
    }
    return q;
  }

  // The editor's questions. Strict (for saving): null after marking and showing what to fix.
  // What a question still needs before it can be saved: the field, the message on Save, and
  // the short form its head shows meanwhile (none for missing text: the head says so).
  // A correct answer students could not type with the question's "Students can type": which one,
  // what in it is not allowed, and the setting that takes every answer.
  function typingProblems(q) {
    const ok = allowedTest(q.type, q.allowed, q.allowed_chars);
    if (!ok) return [];
    const label = id => `“${allowedLabel(q.type, id)}”`;
    if (q.type === 'numeric') {
      // Any number can be written with digits, minus, comma, dot and ×10ⁿ.
      if (q.answer == null || (q.allowed !== 'digits' && q.allowed !== 'custom')) return [];
      const text = exact(q.answer);
      if ([...text].every(ok)) return [];
      return [['.q-allowed', `students can't type the answer ${text} with ${label(q.allowed)}: choose ${label('')}.`, `Answer ${text} can't be typed`]];
    }
    const answers = q.type === 'short_answer' ? q.accepted_answers || [] : blankAnswersOf(q).flat();
    const bad = answers.find(a => [...a].some(c => !ok(c)));
    if (bad == null) return [];
    const chars = [...new Set([...bad].filter(c => !ok(c)))].map(c => (c === ' ' ? 'space' : c)).join(' ');
    const fits = id => answers.every(a => { const t = allowedTest(q.type, id); return !t || [...a].every(t); });
    const better = ['digits', 'number', 'letters', 'alnum', ''].filter(id => ALLOWED_FOR[q.type].includes(id)).find(fits) ?? '';
    return [['.q-allowed', `students can't type the answer “${bad}” with ${label(q.allowed)} (it has ${chars}): choose ${label(better)}, or change the answer.`,
      `Answer “${bad}” can't be typed`]];
  }

  function cardProblems(card, q = readCard(card)) {
    const out = [];
    if (isPoolItem(q)) {
      if (q.count < 1) out.push(['.q-pool-count', 'it draws at least one question.', 'Draws none']);
      if (q.points < 0) out.push(['.q-pool-points', 'points must be 0 or more.', 'Points below 0']);
      // Every student gets the same number of questions, so an item must get its count.
      if (EX.pool && q.count > poolMost(q)) {
        out.push(['.q-pool-count', `it asks for ${q.count}, but the pool has only ${poolMost(q)} it can draw (one of each linked set). Every student must get the same number of questions.`, `Only ${poolMost(q)} can be drawn`]);
      } else if (EX.pool && poolShortfall(q) != null) {
        out.push(['.q-pool-count', `beside the other pool items, only ${poolShortfall(q)} of its ${q.count} can be drawn: they share questions or links. Every student must get the same number of questions.`,
          `Only ${poolShortfall(q)} can be drawn beside the other items`]);
      }
      return out;
    }
    if (!q.prompt && !q.images && !(q.type === 'fill_blanks' && q.template?.trim())) out.push(['.q-prompt', 'it needs text or an image.', '']);
    if (q.type !== 'text_only' && (num(card.querySelector('.q-points').value) ?? -1) < 0) out.push(['.q-points', 'points must be 0 or more.', 'Points below 0']);
    if (q.type === 'multiple_select') {
      if (q.options.length < 2) out.push(['.q-options', 'it needs at least two options.', 'Needs two options']);
      else if (new Set(q.options).size !== q.options.length) out.push(['.q-options', 'two options have the same text.', 'Two options are the same']);
      else if (!q.correct_answers.length) out.push(['.q-options', 'tick the correct option.', 'No correct option ticked']);
    }
    if (q.type === 'numeric' && q.answer == null) out.push(['.q-answer', 'enter the correct answer as a number.', 'No correct answer']);
    if (q.type === 'true_false' && typeof q.answer !== 'boolean') out.push(['.q-tf', 'choose whether it is true or false.', 'True or false not chosen']);
    if (q.type === 'fill_blanks') {
      if (!q.answer.length) out.push(['.q-blanks', 'write the line with its blanks, each answer between [[ and ]].', 'No blanks yet']);
      else if (blankInMath(card.querySelector('.q-blanks').value)) out.push(['.q-blanks', 'a blank is inside $…$: move it out of the maths.', 'A blank is inside $…$']);
    }
    if (q.allowed === 'custom' && !q.allowed_chars) out.push(['.q-allowed-chars', 'type the characters students may use.', 'No allowed characters']);
    else if (ALLOWS.includes(q.type)) out.push(...typingProblems(q));
    return out;
  }

  let _collectLinks = null; // how many questions share each link, while collecting
  function collectQuestionCards({ strict = true } = {}) {
    _shortfalls = null;
    const questions = [];
    let first = null;
    let n = 0;
    _collectLinks = linkCounts(questionCards());
    try {
      for (const card of questionCards()) collectOne(card);
    } finally {
      _collectLinks = null;
    }
    function collectOne(card) {
      const q = readCard(card);
      const label = q.type === 'text_only' ? 'An information item' : isPoolItem(q) ? 'A pool item' : EX.view === 'pool' ? 'A question' : `Question ${++n}`;
      questions.push(q);
      if (!strict) return;
      card.querySelectorAll('.field-error').forEach(el => el.classList.remove('field-error'));
      for (const [selector, message] of cardProblems(card, q)) {
        const el = card.querySelector(selector);
        el?.classList.add('field-error');
        if (!first) first = { card, el, message: `${label}: ${message}` };
      }
    }
    if (first) {
      revealPoolCard(first.card);
      setCollapsed(first.card, false);
      if (first.card.querySelector('.q-explain') && first.el?.closest('.q-explain')) first.card.querySelector('.q-explain').open = true;
      refreshQuestions();
      toast(first.message, 'err');
      if (first.el) first.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); else bringIntoView(first.card);
      setTimeout(() => (first.el?.matches?.('input, textarea, select') ? first.el : first.card.querySelector('.q-opt-text, .q-prompt'))?.focus({ preventScroll: true }), 300);
      return null;
    }
    return questions;
  }

  // The tab's Save (and Ctrl/Cmd+S) while the questions editor is open.
  async function saveQuestions() {
    const exam = examById(EX.examId);
    if (document.querySelector('#qe-list .q-image.is-adding')) { toast('Images are still being added: save once they are in', 'err'); return false; }
    const questions = collectQuestionCards();
    if (!exam || !questions) return false;
    // Students submitted, or are taking it: what the save does to them, asked first.
    const changes = examChanges(exam.questions, questions);
    if (!(await confirmExamChanges(exam, changes))) return false;
    try {
      await rpc('exam_save_questions', { p_id: exam.id, p_questions: questions });
    } catch (error) {
      toast('Save failed: ' + error.message, 'err');
      return false;
    }
    const before = exam.questions;
    exam.questions = questions;
    rememberSavedSection();
    const scaled = exam.submission_count && changes.some(c => c.points && !c.removed && !c.added);
    toast(`Questions saved (${questionCount(questions)})${scaled ? ': points already given keep their share of the new points' : ''}`, 'ok');
    // An answer key changed where students already have points: offer to regrade them.
    offerRegradeAfterSave(exam, before).catch(error => toast(`Regrading could not be checked: ${error.message}`, 'err'));
    return true;
  }
  // Ctrl+S: the questions editor or the pool, or the grading page's points (staying on the page).
  const saveExamsSection = () => (EX.view === 'settings' ? saveExam(_settings) : EX.view === 'questions' ? saveQuestions() : EX.view === 'pool' ? savePool()
    : EX.view === 'grading' && onGradingPage() ? saveGrades(null, { leave: false }) : true);


  // ── The question pool ──
  // The course's questions for every semester, a section per module (the Modules tab's, in its
  // order; then others the pool names; then questions without a module), each with an Add
  // question at its foot. The cards are the questions editor's, without points (an exam's pool
  // item gives them), with the module and a link: questions linked together are kept apart, a
  // student gets one of them at most. Drag a card to another module to move it there.
  const POOL_TYPES = Object.keys(QUESTION_TYPES).filter(t => t !== 'text_only');
  // The modules the pool shows: those of poolModules, and a place for questions without one when
  // the course has no modules.
  function poolGroupModules() {
    const groups = document.querySelectorAll('#qe-list .pool-group');
    if (groups.length) return [...groups].map(g => g.dataset.module);
    const list = poolModules();
    return list.length ? list : [''];
  }

  async function showPool(body = document.getElementById('section-body')) {
    if (!canManage()) return;
    if (EX.view !== 'pool' || !EX.pool) {
      body.innerHTML = loadingHtml(null, '', 'Loading the question pool…');
      await loadPool();
    }
    Object.assign(EX, { poolQuery: '', poolFilter: 'all', poolKind: '', poolSet: null, poolSnap: null });
    if (!EX.pool) return toast('The question pool is not installed yet: run supabase/exams/2-functions.sql', 'err');
    EX.view = 'pool';
    EX.examId = null;
    EX.linking = null;
    body.onclick = onQuestionsClick;
    body.onchange = onQuestionsChange;
    body.oninput = onQuestionsInput;
    body.onkeydown = onQuestionsKeydown;
    body.onpaste = onQuestionsPaste;
    body.ondragover = onQuestionsDragOver;
    body.ondragleave = onQuestionsDragLeave;
    body.ondrop = onQuestionsDrop;
    const modules = poolModules();
    if (!modules.length) modules.push('');
    body.innerHTML = poolViewHtml(modules);
    const imagesLoaded = loadPoolImages();
    const questions = EX.pool.questions;
    for (const q of questions) {
      const module = String(q.module || '').trim();
      groupList(modules.includes(module) ? module : modules[modules.length - 1]).appendChild(questionCard(q, { collapsed: true, pool: true }));
    }
    refreshQuestions();
    EX.sortables = [...document.querySelectorAll('#qe-list .pool-group-list')].map(poolSortable).filter(Boolean);
    applyPoolFolds();
    EX.sortable = { option: (key, value) => EX.sortables.forEach(s => s.option(key, value)) };
    finishSectionLoad(body);
    imagesLoaded.then(() => { if (EX.view === 'pool') questionCards().forEach(card => { renderCardImages(card); renderOptions(card); }); });
  }

  function poolViewHtml(modules) {
    const header = COURSE_HEADERS.get(JSON.stringify([EX.course, EX.isArchive])) || {};
    const more = [
      { label: 'Select questions', icon: 'fa-regular fa-square-check', attrs: 'data-qe="select"', title: 'Duplicate or delete several at once' },
      { label: 'Fold all', icon: 'fa-solid fa-down-left-and-up-right-to-center', attrs: 'data-qe="collapse"' },
      { label: 'Open all modules', icon: 'fa-solid fa-folder-open', attrs: 'data-qe="pool-open-all"' },
      { label: 'Fold all modules', icon: 'fa-solid fa-folder', attrs: 'data-qe="pool-fold-all"' },
      { separator: true },
      { label: 'Import questions', icon: 'fa-solid fa-file-import', attrs: 'data-qe="import"', title: 'From a file, pasted, or the course\'s exams' },
      { label: 'Export the pool', icon: 'fa-solid fa-file-export', attrs: 'data-qe="export"', title: 'One ZIP, to import elsewhere' },
    ];
    return `
      <div class="section-topbar qe-topbar qe-pool-topbar">
        ${listNavHtml('pool')}
        <label class="qe-sel-all" title="Select every question, or none"><input type="checkbox" id="qe-select-all" data-no-dirty><span id="qe-select-count">0 selected</span></label>
        <div class="add-bar qe-tools">
          <button type="button" class="btn-sm btn-green qe-add-btn" data-qe="add-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="qe-add-menu"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add question</button>
        </div>
        ${rowMenuHtml(more, { label: 'More: select, fold, import and export', className: 'qe-more' })}
        <div class="add-bar qe-sel-actions">
          <button type="button" class="btn-sm btn-secondary" data-qe="select-duplicate"><i class="fa-regular fa-copy" aria-hidden="true"></i> Duplicate</button>
          <button type="button" class="btn-sm btn-red" data-qe="select-delete"><i class="fa-regular fa-trash-can" aria-hidden="true"></i> Delete</button>
        </div>
        <button type="button" class="btn-sm qe-sel-done" data-qe="select-done" title="Stop selecting (Esc)"><i class="fa-solid fa-check" aria-hidden="true"></i> Done</button>
        <button class="btn-sm btn-save-section is-clean" id="section-save-btn" disabled title="Nothing to save" onclick="saveCurrentSection()"><i class="fa-solid fa-floppy-disk" style="margin-right:6px"></i>Save</button>
        ${addMenuHtml(POOL_TYPES, false)}
        <div class="qe-pool-linking" id="pool-linking" hidden></div>
      </div>
      <div class="qe-head pool-head">
        <span class="exam-muted" id="qe-summary"></span>
      </div>
      <p class="qe-pool-intro">${x(header.code || EX.course)}'s questions for every semester, by module. Exams draw from them with <strong>Add question</strong>, <strong>From the pool</strong>; of linked questions, a student gets one at most.</p>
      <div class="roster-tools pool-tools" data-no-dirty>
        <div class="roster-filters" id="pool-filters" role="group" aria-label="Show"></div>
        <label class="pool-kind"><span class="sr-only">Type</span><select id="pool-kind" data-no-dirty></select></label>
        <input type="search" class="classlist-search pool-search" placeholder="Search" aria-label="Search the pool's questions" autocomplete="off" data-no-dirty>
      </div>
      <div class="qe-list pool-groups" id="qe-list">${modules.map(poolGroupHtml).join('')}</div>
      <div class="block-add-bar pool-add-module"><button type="button" class="block-add-btn" data-qe="pool-add-module"><i class="fa-solid fa-folder-plus" aria-hidden="true"></i>Add module</button></div>
      <div class="qe-empty" id="qe-empty" hidden></div>`;
  }

  // A module of the pool's own (an import's, or added here), not one of the course's: tagged
  // Custom. Questions belong to a module by its name, so a course module given the same name
  // (Modules tab) takes them, and the tag goes.
  const isCustomModule = module => !!module && !EX.modules.includes(module);
  function poolGroupHtml(module) {
    return `<section class="pool-group" data-module="${x(module)}" data-page="0">
      <header class="pool-group-head"><button type="button" class="pool-group-toggle" data-pool-fold aria-expanded="true">
        <i class="fa-solid fa-chevron-down pool-group-chevron" aria-hidden="true"></i><h4 class="pool-group-title">${x(moduleLabel(module))}</h4>
        ${isCustomModule(module) ? '<span class="pool-group-custom" title="Not a course module. A course module of this name takes its questions.">Custom</span>' : ''}
        <span class="pool-group-count"></span></button></header>
      <div class="pool-group-list"></div>
      <nav class="pool-pages" aria-label="Pages of ${x(moduleLabel(module))}" hidden></nav>
      <div class="block-add-bar pool-group-foot"><button type="button" class="block-add-btn" data-qe="add-menu" data-module="${x(module)}" aria-haspopup="menu" aria-expanded="false"><i class="fa-solid fa-plus" aria-hidden="true"></i>Add question</button></div>
    </section>`;
  }
  const groupOf = module => [...document.querySelectorAll('#qe-list .pool-group')].find(g => g.dataset.module === module) || null;
  const groupList = module => groupOf(module)?.querySelector('.pool-group-list');
  // Cards move between modules by dragging, as within one.
  // While a card is dragged, folded modules open a strip to drop it in.
  const poolSortable = list => (window.Sortable ? Sortable.create(list, {
    group: 'pool-questions', handle: '.qcard-grip', draggable: '.qcard', animation: 150, ghostClass: 'qcard-ghost',
    onStart: () => document.getElementById('qe-list')?.classList.add('is-dragging'),
    onEnd: e => {
      document.getElementById('qe-list')?.classList.remove('is-dragging');
      syncCardModule(e.item);
      refreshQuestions();
      revealPoolCard(e.item);
      markDirty();
    },
  }) : null);
  // A module the pool doesn't show yet (an import names it): added before "No module".
  function ensureGroup(module) {
    if (groupOf(module)) return groupOf(module);
    const none = module !== '' && groupOf('');
    if (none) none.insertAdjacentHTML('beforebegin', poolGroupHtml(module));
    else document.getElementById('qe-list').insertAdjacentHTML('beforeend', poolGroupHtml(module));
    const sortable = poolSortable(groupList(module));
    if (sortable) EX.sortables.push(sortable);
    // Every card's module choice lists it.
    const modules = poolGroupModules();
    document.querySelectorAll('#qe-list .q-module').forEach(select => {
      const value = select.value;
      select.innerHTML = modules.map(m => `<option value="${x(m)}">${x(moduleLabel(m))}</option>`).join('');
      select.value = value;
    });
    return groupOf(module);
  }
  // A module of the pool's own, by name: an empty one until a question goes in (added there, or
  // moved with its Module choice or by dragging), and kept with its questions once saved. A name
  // the pool has already (in any case) opens that module instead.
  function addPoolModule() {
    const ov = overlay('pool-module', { wide: false });
    ov.title('New Module');
    ov.body.innerHTML = `<div class="form-group"><label class="form-label" for="pool-module-name">Name</label>
      <input type="text" id="pool-module-name" maxlength="120" autocomplete="off"></div>
      <p class="form-hint">Kept once a question is in it.</p>`;
    ov.foot.innerHTML = '<button class="btn-sm btn-green" type="button" id="pool-module-add"><i class="fa-solid fa-plus" style="margin-right:5px"></i>Add module</button>';
    const add = () => {
      const name = document.getElementById('pool-module-name').value.replace(/\s+/g, ' ').trim();
      if (!name) { toast('Give the module a name', 'err'); return; }
      const same = poolGroupModules().find(m => m && m.toLowerCase() === name.toLowerCase());
      if (same == null && name.toLowerCase() === NO_MODULE.toLowerCase()) { toast(`"${NO_MODULE}" is the pool's own`, 'err'); return; }
      ov.close();
      const group = same != null ? groupOf(same) : ensureGroup(name);
      if (!group) return;
      if (same != null) toast(`${same} is in the pool already`, 'ok');
      if (group.classList.contains('is-folded')) setGroupFolded(group, false);
      refreshQuestions();
      bringIntoView(group);
      group.classList.add('is-new-module');
      setTimeout(() => group.classList.remove('is-new-module'), 1600);
    };
    document.getElementById('pool-module-add').onclick = add;
    ov.body.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    ov.open();
    setTimeout(() => document.getElementById('pool-module-name')?.focus(), 60);
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !EX.linking || !inQuestionEditor() || Dialogs.top()) return;
    e.preventDefault();
    EX.linking = null;
    refreshQuestions();
  });

  // A card dragged to another module takes that module.
  function syncCardModule(card) {
    const module = card.closest('.pool-group')?.dataset.module;
    const select = card.querySelector('.q-module');
    if (select && module != null && select.value !== module) select.value = module;
  }

  // Each module's count (and what kinds), the empty ones, and the pool's summary.
  function refreshPoolGroups(attention) {
    let total = 0, filled = 0;
    document.querySelectorAll('#qe-list .pool-group').forEach(group => {
      const cards = [...group.querySelectorAll('.pool-group-list > .qcard')];
      total += cards.length;
      if (cards.length) filled++;
      const kinds = {};
      cards.forEach(c => { kinds[c.dataset.type] = (kinds[c.dataset.type] || 0) + 1; });
      group.querySelector('.pool-group-count').textContent = cards.length
        ? `${cards.length} question${cards.length === 1 ? '' : 's'}: ${Object.entries(kinds).map(([t, n]) => `${n} ${QUESTION_TYPES[t].label.toLowerCase()}`).join(', ')}` : '';
      group.classList.toggle('is-empty', !cards.length);
    });
    const sets = new Set([...linkCounts(questionCards())].filter(([, n]) => n > 1).map(([apart]) => apart));
    arrangePoolLinks();
    renderPoolFilters();
    pagePool();
    document.getElementById('qe-summary').textContent = total
      ? `${total} question${total === 1 ? '' : 's'} in ${filled} module${filled === 1 ? '' : 's'}${sets.size ? `, ${sets.size} linked set${sets.size === 1 ? '' : 's'}` : ''}${attention ? `, ${attention} to fix` : ''}`
      : 'No questions yet';
    renderPoolLinking();
  }

  // ── Folding the pool's modules, its pages, its search, and linked sets together ──
  // A module folds from its heading, as this browser remembers per course (a long pool starts
  // folded). Each module shows 15 questions a page; a linked set is never split, and every card
  // stays on the page, hidden, so dragging to another module, linking across pages and saving
  // work as before. A search shows the questions that match, in every module.
  const POOL_PAGE = 15;
  const poolFoldKey = () => `pool_folded:${EX.pool?.course || EX.course}`;
  function poolFolds() {
    try { const saved = JSON.parse(localStorage.getItem(poolFoldKey()) || 'null'); if (saved && typeof saved === 'object') return saved; } catch { }
    return null;
  }
  function applyPoolFolds() {
    const saved = poolFolds();
    const long = (EX.pool?.questions.length || 0) > 20;
    document.querySelectorAll('#qe-list .pool-group').forEach(group => {
      const folded = saved && group.dataset.module in saved ? !!saved[group.dataset.module] : long;
      setGroupFolded(group, folded, false);
    });
  }
  // Opening bounces a little and folding is quick (css/course-exams.css .is-opening, .is-closing);
  // when remembered from before (remember false), it just is.
  function setGroupFolded(group, folded, remember = true) {
    const was = group.classList.contains('is-folded');
    clearTimeout(group._foldTimer);
    group.classList.remove('is-opening', 'is-closing');
    if (remember && was !== folded && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (folded) {
        group.classList.add('is-closing');
        group._foldTimer = setTimeout(() => { group.classList.remove('is-closing'); group.classList.add('is-folded'); }, 150);
      } else {
        group.classList.remove('is-folded');
        group.classList.add('is-opening');
        group._foldTimer = setTimeout(() => group.classList.remove('is-opening'), 450);
      }
    } else group.classList.toggle('is-folded', folded);
    group.querySelector('.pool-group-toggle')?.setAttribute('aria-expanded', String(!folded));
    if (!remember) return;
    const saved = poolFolds() || {};
    saved[group.dataset.module] = folded;
    try { localStorage.setItem(poolFoldKey(), JSON.stringify(saved)); } catch { }
  }
  // While searching, a module with matches opens to show them, and its heading folds and opens it
  // for the search alone: what this browser remembers comes back once the search ends.
  function setSearchFolded(group, folded) {
    group.classList.toggle('is-search-folded', folded);
    group.querySelector('.pool-group-toggle')?.setAttribute('aria-expanded', String(!folded));
  }
  function onPoolNav(btn) {
    const group = btn.closest('.pool-group');
    if (!group) return;
    if ('poolFold' in btn.dataset) {
      if (group.classList.contains('is-searching')) return setSearchFolded(group, !group.classList.contains('is-search-folded'));
      return setGroupFolded(group, !group.classList.contains('is-folded'));
    }
    group.dataset.page = btn.dataset.poolPage;
    pagePool();
    group.querySelector('.pool-group-head').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // How many questions share each link.
  function linkCounts(cards) {
    const counts = new Map();
    for (const card of cards) {
      const apart = card.querySelector('.q-apart')?.value;
      if (apart) counts.set(apart, (counts.get(apart) || 0) + 1);
    }
    return counts;
  }

  // Each module's linked questions one after another, under a line that says they are linked
  // (how many in all: a set can span modules), with Show them all. Cards move only when a set is
  // not together yet (after linking, or a drag).
  function arrangePoolLinks() {
    const totals = linkCounts(questionCards());
    document.querySelectorAll('#qe-list .pool-group-list').forEach(list => {
      const cards = [...list.querySelectorAll(':scope > .qcard')];
      const apartOf = c => c.querySelector('.q-apart')?.value || '';
      const order = [], placed = new Set();
      for (const card of cards) {
        if (placed.has(card)) continue;
        const apart = apartOf(card);
        for (const c of apart ? cards.filter(o => apartOf(o) === apart) : [card]) { order.push(c); placed.add(c); }
      }
      if (order.some((c, i) => c !== cards[i])) {
        const focused = list.contains(document.activeElement) ? document.activeElement : null;
        order.forEach(c => list.appendChild(c));
        focused?.focus({ preventScroll: true });
      }
      const heads = [];
      order.forEach((card, i) => {
        const apart = apartOf(card), before = i ? apartOf(order[i - 1]) : '', after = order[i + 1] ? apartOf(order[i + 1]) : '';
        const inSet = !!apart && (apart === before || apart === after);
        card.classList.toggle('in-link-set', inSet);
        card.classList.toggle('link-set-last', inSet && apart !== after);
        if (inSet) card.style.setProperty('--link-hue', hashOf(apart) % 360); else card.style.removeProperty('--link-hue');
        if (inSet && apart !== before) heads.push([card, apart, totals.get(apart) || 0]);
      });
      // The lines over the sets, rewritten only when the sets changed.
      const sig = heads.map(([card, apart, n]) => `${card.dataset.qid}:${apart}:${n}`).join('|');
      if (list.dataset.links === sig) return;
      list.dataset.links = sig;
      list.querySelectorAll(':scope > .pool-link-head').forEach(h => h.remove());
      for (const [card, apart, n] of heads) {
        card.insertAdjacentHTML('beforebegin', `<div class="pool-link-head" style="--link-hue:${hashOf(apart) % 360}" data-set="${x(apart)}">
          <i class="fa-solid fa-link" aria-hidden="true"></i><span>Linked, ${n} questions: a student gets one of them at most</span>
          <button type="button" class="exam-link-btn" data-pool-set="${x(apart)}">Show ${n === 2 ? 'both' : `all ${n}`}</button></div>`);
      }
    });
  }

  // The pages of a module's cards: about POOL_PAGE each, a linked set never split.
  function poolPages(cards) {
    const pages = [];
    let page = [];
    for (let i = 0; i < cards.length;) {
      const apart = cards[i].querySelector('.q-apart')?.value || '';
      let j = i + 1;
      while (apart && j < cards.length && (cards[j].querySelector('.q-apart')?.value || '') === apart) j++;
      const unit = cards.slice(i, j);
      if (page.length && page.length + unit.length > POOL_PAGE) { pages.push(page); page = []; }
      page.push(...unit);
      i = j;
    }
    if (page.length) pages.push(page);
    return pages;
  }
  // The filters beside the search: one of All, With figures, Linked, To fix; and a type. They
  // work as the search does: every module shows the questions that match, folded or not.
  const POOL_FILTERS = [
    ['all', 'All', () => true],
    ['figures', 'With figures', card => cardImageIds(card).length > 0 || [...card.querySelectorAll('.q-opt-image')].some(i => i.value)],
    ['linked', 'Linked', (card, links) => (links.get(card.querySelector('.q-apart')?.value || '') || 0) > 1],
    ['fix', 'To fix', card => !!card.querySelector('.qcard-badge.is-warn')],
  ];
  const poolFiltering = () => !!(EX.poolQuery || EX.poolKind || EX.poolSet || (EX.poolFilter && EX.poolFilter !== 'all'));
  function renderPoolFilters() {
    const bar = document.getElementById('pool-filters'), kind = document.getElementById('pool-kind');
    if (!bar || !kind) return;
    const cards = questionCards(), links = linkCounts(cards);
    const ofKind = cards.filter(c => !EX.poolKind || c.dataset.type === EX.poolKind);
    setHtml(bar, POOL_FILTERS.map(([id, label, test]) => {
      const n = ofKind.filter(c => test(c, links)).length;
      return `<button type="button" data-pool-filter="${id}" aria-pressed="${(EX.poolFilter || 'all') === id}"${n || id === 'all' || EX.poolFilter === id ? '' : ' disabled'}>${label}<span>${n}</span></button>`;
    }).join(''));
    const kinds = POOL_TYPES.filter(t => cards.some(c => c.dataset.type === t) || EX.poolKind === t);
    const options = `<option value="">All types</option>${kinds.map(t => `<option value="${t}">${x(QUESTION_TYPES[t].label)} (${cards.filter(c => c.dataset.type === t).length})</option>`).join('')}`;
    if (kind.dataset.options !== options) { kind.dataset.options = options; kind.innerHTML = options; }
    kind.value = EX.poolKind || '';
    kind.classList.toggle('is-on', !!EX.poolKind);
  }
  function setPoolFilter({ filter = EX.poolFilter, kind = EX.poolKind } = {}) {
    Object.assign(EX, { poolFilter: filter || 'all', poolKind: kind || '', poolSet: null });
    renderPoolFilters();
    pagePool({ refilter: true });
  }

  const poolCardText = card => [card.querySelector('.q-prompt')?.value, ...[...card.querySelectorAll('.q-opt-text, .q-answer, .q-accepted, .q-blanks')].map(el => el.value)]
    .join(' ').toLowerCase();

  // A search or filter picks its questions when it is typed or chosen, and keeps them: changing a
  // question it found (so it no longer matches) never hides it, and questions added meanwhile (new,
  // duplicated, imported) show too. Typing it again, or another filter, picks again.
  function pagePool({ refilter = false } = {}) {
    const query = poolFiltering();
    if (!query) EX.poolSnap = null;
    else if (refilter || !EX.poolSnap) {
      const text = EX.poolQuery || '', kind = EX.poolKind || '', set = EX.poolSet || '';
      const test = (POOL_FILTERS.find(f => f[0] === EX.poolFilter) || POOL_FILTERS[0])[2];
      const cards = questionCards(), links = linkCounts(cards);
      const matches = card => (!kind || card.dataset.type === kind) && test(card, links) && (!text || poolCardText(card).includes(text))
        && (!set || card.querySelector('.q-apart')?.value === set);
      EX.poolSnap = { hits: new Set(cards.filter(matches).map(c => c.dataset.qid)), seen: new Set(cards.map(c => c.dataset.qid)) };
    }
    const shown = card => EX.poolSnap.hits.has(card.dataset.qid) || !EX.poolSnap.seen.has(card.dataset.qid);
    document.getElementById('qe-list')?.classList.toggle('is-set-view', !!EX.poolSet);
    let found = 0;
    document.querySelectorAll('#qe-list .pool-group').forEach(group => {
      const cards = [...group.querySelectorAll('.pool-group-list > .qcard')];
      const nav = group.querySelector('.pool-pages');
      const toggle = group.querySelector('.pool-group-toggle');
      if (query) {
        let hits = 0;
        cards.forEach(card => { const hit = shown(card); card.classList.toggle('is-paged-out', !hit); if (hit) hits++; });
        found += hits;
        group.classList.add('is-searching');
        group.classList.toggle('is-filtered-out', !hits);
        toggle?.setAttribute('aria-expanded', String(!group.classList.contains('is-search-folded')));
        nav.hidden = true;
      } else {
        group.classList.remove('is-searching', 'is-filtered-out', 'is-search-folded');
        toggle?.setAttribute('aria-expanded', String(!group.classList.contains('is-folded')));
        const pages = poolPages(cards);
        const at = Math.max(0, Math.min(Number(group.dataset.page) || 0, pages.length - 1));
        group.dataset.page = at;
        pages.forEach((page, i) => page.forEach(card => card.classList.toggle('is-paged-out', i !== at)));
        nav.hidden = pages.length < 2;
        if (pages.length > 1) {
          const from = pages.slice(0, at).reduce((n, p) => n + p.length, 0);
          const html = `<span class="pool-pages-range">${from + 1}–${from + pages[at].length} of ${cards.length}</span>
            <button type="button" class="pool-page" data-pool-page="${at - 1}" ${at ? '' : 'disabled'} aria-label="Previous page"><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
            ${pageNumbers(at, pages.length).map(i => i == null ? '<span class="pool-page-gap">…</span>'
              : `<button type="button" class="pool-page" data-pool-page="${i}" ${i === at ? 'aria-current="page"' : ''}>${i + 1}</button>`).join('')}
            <button type="button" class="pool-page" data-pool-page="${at + 1}" ${at < pages.length - 1 ? '' : 'disabled'} aria-label="Next page"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`;
          setHtml(nav, html);
        }
      }
      // A set's line shows with its first question.
      group.querySelectorAll('.pool-group-list > .pool-link-head').forEach(head => {
        head.hidden = !!head.nextElementSibling?.classList.contains('is-paged-out');
      });
    });
    // What the filters left, and the way back to everything.
    let note = document.getElementById('pool-search-none');
    if (!query) { note?.remove(); return; }
    if (!note) {
      document.getElementById('qe-list')?.insertAdjacentHTML('beforebegin', '<p class="pool-search-none" id="pool-search-none"></p>');
      note = document.getElementById('pool-search-none');
    }
    if (!note) return;
    // A linked set: how many it has now (one unlinked here may leave it with one, no link).
    const members = EX.poolSet ? linkCounts(questionCards()).get(EX.poolSet) || 0 : 0;
    setHtml(note, `<span>${EX.poolSet ? (members > 1
      ? `<i class="fa-solid fa-link" aria-hidden="true"></i> Linked, ${members} questions: a student gets one of them at most. To take one out, use <i class="fa-solid fa-link-slash" aria-label="Unlink"></i> on its card; the others stay linked.`
      : 'These questions are no longer linked.')
      : found ? `${found} question${found === 1 ? '' : 's'} shown` : 'No question matches'}</span>
      <button type="button" class="exam-link-btn" data-qe="pool-show-all">Show all</button>`);
  }
  function clearPoolFilters() {
    const search = document.querySelector('.pool-search');
    if (search) search.value = '';
    EX.poolQuery = '';
    setPoolFilter({ filter: 'all', kind: '' });
  }

  // A linked set's questions together, wherever they are: from a card's link badge, or the line
  // over a set.
  function showLinkedSet(apart) {
    if (!apart || EX.view !== 'pool') return;
    const search = document.querySelector('.pool-search');
    if (search) search.value = '';
    Object.assign(EX, { poolQuery: '', poolFilter: 'all', poolKind: '' });
    renderPoolFilters();
    EX.poolSet = apart;
    pagePool({ refilter: true });
    const note = document.getElementById('pool-search-none');
    if (note && note.getBoundingClientRect().top < 120) note.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // A card brought into view: its module open, on the page that has it, outside a search that
  // hides it.
  function revealPoolCard(card) {
    const group = card?.closest('.pool-group');
    if (!group || EX.view !== 'pool') return;
    if (group.classList.contains('is-folded') && !group.classList.contains('is-searching')) setGroupFolded(group, false);
    if (group.classList.contains('is-search-folded')) setSearchFolded(group, false);
    // Hidden by a search or filter: shown with what it found.
    if (poolFiltering() && EX.poolSnap && card.classList.contains('is-paged-out')) EX.poolSnap.hits.add(card.dataset.qid);
    const pages = poolPages([...group.querySelectorAll('.pool-group-list > .qcard')]);
    const at = pages.findIndex(page => page.includes(card));
    if (at >= 0) group.dataset.page = at;
    pagePool();
  }

  // ── Linking pool questions (on the pool's cards) ──
  // The link of a card: the others with the same "apart".
  const linkedCards = card => {
    const apart = card.querySelector('.q-apart')?.value;
    return apart ? questionCards().filter(c => c !== card && c.querySelector('.q-apart')?.value === apart) : [];
  };
  const cardName = card => poolQuestionName({ prompt: card.querySelector('.q-prompt')?.value || '' });

  // Link on a card: chosen first, then the question to link it with (its Link again, or Cancel,
  // stops). Joining two linked sets makes one; Unlink takes the first one out of its set.
  function onCardLink(card) {
    const source = EX.linking && questionCards().find(c => c.dataset.qid === EX.linking.id);
    if (!source || source === card) EX.linking = source ? null : { id: card.dataset.qid };
    else {
      const a = source.querySelector('.q-apart'), b = card.querySelector('.q-apart');
      const group = a.value || b.value || newQuestionId();
      const joined = new Set([a.value, b.value].filter(Boolean));
      questionCards().forEach(c => { const input = c.querySelector('.q-apart'); if (input && (c === source || c === card || joined.has(input.value))) input.value = group; });
      EX.linking = null;
      markDirty();
      refreshQuestions();
      revealPoolCard(source);
      return;
    }
    refreshQuestions();
  }
  function unlinkCard(card) {
    const input = card?.querySelector('.q-apart');
    if (!input) return;
    const rest = linkedCards(card);
    input.value = '';
    if (rest.length === 1) rest[0].querySelector('.q-apart').value = '';
    EX.linking = null;
    markDirty();
    refreshQuestions();
  }
  function renderPoolLinking() {
    const banner = document.getElementById('pool-linking');
    if (!banner) return;
    const source = EX.linking && questionCards().find(c => c.dataset.qid === EX.linking.id);
    if (EX.linking && !source) EX.linking = null;
    questionCards().forEach(c => {
      c.classList.toggle('is-link-source', c === source);
      const btn = c.querySelector('[data-qc="link"]');
      if (!btn) return;
      btn.classList.toggle('is-link-target', !!source && c !== source);
      const title = c === source ? 'Cancel linking' : source ? 'Link with the chosen question' : 'Link: a student gets one of them at most';
      btn.title = title;
      btn.setAttribute('aria-label', title);
    });
    banner.hidden = !source;
    if (source) {
      banner.innerHTML = `<i class="fa-solid fa-link" aria-hidden="true"></i><span>Choose the question to link with <strong>${x(cardName(source))}</strong>: its <i class="fa-solid fa-link" aria-hidden="true"></i> button. A student then gets one of them at most.</span>
        ${linkedCards(source).length ? '<button type="button" class="btn-sm btn-secondary" data-qe="pool-unlink">Unlink it</button>' : ''}
        <button type="button" class="btn-sm btn-secondary" data-qe="pool-link-cancel">Cancel</button>`;
    }
  }

  async function savePool() {
    if (document.querySelector('#qe-list .q-image.is-adding')) { toast('Images are still being added: save once they are in', 'err'); return false; }
    const questions = collectQuestionCards();
    if (!questions) return false;
    // An exam drawing from the pool is running: students who drew a question that changed,
    // went, moved or got linked lose their answer to it at their next check-in.
    const running = EX.isArchive ? [] : (EX.data?.exams || []).filter(e => hasPool(e.questions) && examStatus(e).key === 'open');
    if (running.length) {
      const now = new Map(questions.map(q => [q.id, q]));
      const touched = EX.pool.questions.filter(q => q?.id && (!now.has(q.id) || pageHashOf(now.get(q.id)) !== pageHashOf(q)
        || String(now.get(q.id).module || '') !== String(q.module || '') || String(now.get(q.id).apart || '') !== String(q.apart || ''))).length;
      if (touched && !(await confirmDialog(`${running.map(examTitle).join(', ')} ${running.length === 1 ? 'is' : 'are'} running now. `
        + `Students who drew ${touched === 1 ? 'the question you changed lose their answer to it' : `one of the ${touched} questions you changed lose their answers to them`} within half a minute: `
        + 'a question whose text or options changed is to be answered again, and one deleted, moved to another module or linked may be swapped for another. '
        + 'Papers already submitted keep the questions as they were.', { title: 'An Exam Is Running', okLabel: 'Save', okIcon: 'fa-floppy-disk' }))) return false;
    }
    const keys = new Map(EX.pool.questions.filter(q => q?.id).map(q => [q.id, gradingKeyOf(q)]));
    try {
      EX.pool.questions = await rpc('exam_save_pool', { p_sheet: EX.course, p_archive: EX.isArchive, p_questions: questions });
      EX.pool.updated_at = new Date().toISOString();
    } catch (error) {
      toast('Save failed: ' + error.message, 'err');
      return false;
    }
    rememberSavedSection();
    // A key changed, and an exam drawing from the pool has papers in: those keep the old key.
    const rekeyed = EX.pool.questions.some(q => keys.has(q.id) && keys.get(q.id) !== gradingKeyOf(q))
      && !EX.isArchive && (EX.data?.exams || []).some(e => hasPool(e.questions) && e.submission_count);
    toast(rekeyed ? `Pool saved (${questions.length}): papers already submitted keep the old answer key. Their exam's Grades offers to regrade them.`
      : `Pool saved (${questions.length})`, 'ok');
    return true;
  }

  // A pool item's head: what it draws from.
  function poolSummary(item) {
    const kinds = item.kinds.map(t => QUESTION_TYPES[t]?.label).filter(Boolean);
    const all = EX.pool ? poolModules(EX.pool.questions.filter(q => q?.id && QUESTION_TYPES[q.type] && q.type !== 'text_only')) : [];
    const left = all.filter(m => !item.modules.includes(m));
    const modules = item.modules.length > 1 && left.length && left.length < item.modules.length && item.modules.every(m => all.includes(m))
      ? `all modules except ${left.map(moduleLabel).join(', ')}` : item.modules.map(moduleLabel).join(', ');
    return `${kinds.length ? kinds.join(', ') : 'Any type'} from ${modules || 'all modules'}`;
  }


  // ── Preview: the exam page in a new tab, taken as a student would, where nothing is saved or sent ──
  // The tab (/exam/?preview=<exam id>) asks this one for its exam once it has loaded, and again
  // after a reload, and gets the questions as they are in the editor, without the answers. It
  // needn't be visible or open, and the timer starts when the tab does.
  const EXAM_PAGE = new URL('exam/', window.TEACHING_CONFIG.appBaseUrl);
  const _previews = new Map(); // exam id → { payload, waiting: tabs that asked before it was ready }

  // As students receive questions (exam_private.student_questions).
  const studentQuestion = ({ correct_answers, accepted_answers, answer, tolerance, explanation, pool, module, apart, ...rest }) => rest;

  // Pool items: the draw of the student the questions editor shows (Student 1 elsewhere).
  // Each preview (and each Try again in it) is another student: their own order of the questions
  // and of the options, and their own draw from the pool, as two students would differ.
  const previewStudent = () => 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 1000000);
  async function tryAsStudent(exam, questions) {
    if (!exam) return;
    const source = questions;
    const draw = () => (hasPool(source) ? drawnQuestions(source, sampleDraws(source, previewStudent())) : source);
    if (!draw().length) { toast('Add a question first', 'err'); return; }
    // Opened before anything is awaited, so the browser takes it as the click's own tab.
    const url = new URL(EXAM_PAGE);
    url.searchParams.set('preview', exam.id);
    const entry = { payload: null, waiting: [] };
    _previews.set(exam.id, entry);
    const tab = window.open(url.href, `exam-preview-${exam.id}`);
    if (!tab) { toast('The browser blocked the new tab. Allow pop-ups for this site, then try again.', 'err'); return; }
    await Promise.all([loadImages(exam), hasPool(source) ? loadPoolImages() : null]);
    const header = COURSE_HEADERS.get(JSON.stringify([EX.course, EX.isArchive])) || {};
    const me = S.access || {};
    entry.payload = () => {
      const drawn = draw();
      const ids = allImageIdsOf(drawn);
      return {
        id: exam.id, label: exam.label, type: exam.type, duration_minutes: exam.duration_minutes, hall: exam.hall,
        base: exam.base, weight: exam.weight, sign_in: signInOf(exam), shuffle_questions: exam.shuffle_questions !== false,
        settings: settingsOf(exam), course_code: header.code || EX.course, course_title: header.title || '',
        course_colours: header.theme_colours || '',
        questions: drawn.map(studentQuestion),
        images: Object.fromEntries(ids.filter(id => EX.images[id]).map(id => [id, EX.images[id]])),
        student: { name: me.display_name || me.name || me.email || 'Student', email: me.email || '', student_no: '' },
        seed: `preview:${previewStudent()}`,
      };
    };
    entry.waiting.forEach(tab => sendPreview(tab, entry.payload()));
    entry.waiting = [];
  }

  function sendPreview(source, payload) {
    try { source.postMessage({ type: 'syllabase-exam-preview', payload }, EXAM_PAGE.origin); } catch { }
  }

  window.addEventListener('message', e => {
    if (e.origin !== EXAM_PAGE.origin || e.data?.type !== 'syllabase-exam-preview-ready' || !e.source) return;
    const entry = _previews.get(e.data.examId);
    if (!entry) return;
    if (entry.payload) sendPreview(e.source, entry.payload());
    else entry.waiting.push(e.source);
  });

  // An image at full size, in a new tab (a data URL can't be opened directly).
  async function openImage(src) {
    const tab = window.open('', '_blank');
    if (!tab) { toast('The browser blocked the new tab. Allow pop-ups for this site, then try again.', 'err'); return; }
    tab.location.href = URL.createObjectURL(await (await fetch(src)).blob());
  }

  // A question's images, as loaded (a pool item's left-out questions).
  function questionImagesHtml(q, className = 'qp-images') {
    const sources = imageIdsOf([q]).map(imageSrc).filter(Boolean);
    return sources.length ? `<div class="${className}">${sources.map((src, i) => `<img src="${x(src)}" alt="Image ${i + 1}">`).join('')}</div>` : '';
  }

  // Bold, italic, lists… as students see them (js/format-text.js).
  const promptHtml = text => formatQuestionText(text);


  // ── Import and export ──
  // The exchange format: plain names that another program, or a person, can write.
  const FRIENDLY_TYPES = { multiple_select: 'multiple_choice', true_false: 'true_false', short_answer: 'short_answer', numeric: 'numeric', fill_blanks: 'fill_blanks', long_answer: 'long_answer', code: 'code', attachment: 'file', text_only: 'text' };
  // What students may type, as the exchange format names it (a list of characters otherwise).
  const FRIENDLY_ALLOWED = { digits: 'digits', number: 'number', letters: 'letters', alnum: 'letters_and_digits', any: 'anything' };
  const ALLOWED_ALIASES = { digits: 'digits', digit: 'digits', integer: 'digits', integers: 'digits', whole_number: 'digits', number: 'number', numbers: 'number',
    numeric: 'number', decimal: 'number', letters: 'letters', letter: 'letters', alphabetic: 'letters', letters_and_digits: 'alnum', alphanumeric: 'alnum', alnum: 'alnum' };
  const TYPE_ALIASES = {
    multiple_choice: 'multiple_select', multiple_select: 'multiple_select', mc: 'multiple_select', mcq: 'multiple_select', choice: 'multiple_select',
    single_choice: 'multiple_select', radio: 'multiple_select', true_false: 'true_false', truefalse: 'true_false', true_or_false: 'true_false', boolean: 'true_false', tf: 'true_false',
    short_answer: 'short_answer', short: 'short_answer', text_answer: 'short_answer', fill_in: 'short_answer', fill_in_the_blank: 'short_answer', blank: 'short_answer',
    numeric: 'numeric', number: 'numeric', numerical: 'numeric', calculation: 'numeric',
    fill_blanks: 'fill_blanks', fill_in_the_blanks: 'fill_blanks', fill_in_blanks: 'fill_blanks', blanks: 'fill_blanks', cloze: 'fill_blanks', gap_fill: 'fill_blanks',
    gaps: 'fill_blanks', balance: 'fill_blanks', balance_equation: 'fill_blanks',
    long_answer: 'long_answer', long: 'long_answer', essay: 'long_answer', open: 'long_answer', open_ended: 'long_answer', paragraph: 'long_answer',
    code: 'code', programming: 'code', coding: 'code',
    file: 'attachment', attachment: 'attachment', upload: 'attachment', file_upload: 'attachment',
    text: 'text_only', text_only: 'text_only', info: 'text_only', information: 'text_only', instructions: 'text_only', section: 'text_only', heading: 'text_only',
  };

  // figureName: an image's file name in the exported ZIP (fig-1.png…); without it, images go
  // inside the JSON as data.
  function toFriendly(q, linkName = null, figureName = null) {
    const figure = id => (figureName ? figureName(id) : EX.images[id] || null);
    if (isPoolItem(q)) return { type: 'pool', count: poolCount(q), points: q.points ?? 1, modules: q.modules || [], types: (q.kinds || []).map(t => FRIENDLY_TYPES[t] || t), exclude: q.exclude || [] };
    const out = { type: FRIENDLY_TYPES[q.type] || q.type };
    if (q.module) out.module = q.module;
    // Linked questions share a link name ("A", "B"…): a student gets one of them at most.
    if (q.apart && linkName) out.link = linkName(q.apart);
    if (q.type !== 'text_only') out.points = q.points ?? 1;
    out.question = q.prompt || '';
    if (q.type === 'multiple_select') {
      out.options = q.options || [];
      out.correct = q.correct_answers || [];
      if (q.allow_other) out.other = true;
      // An option's image, in the option's place (null for none).
      const optionImages = (q.options || []).map((o, i) => (q.option_images?.[i] && figure(q.option_images[i])) || null);
      if (optionImages.some(Boolean)) out.option_images = optionImages;
    }
    if (q.type === 'true_false' && typeof q.answer === 'boolean') out.answer = q.answer;
    if (q.type === 'short_answer' && q.accepted_answers?.length) out.accepted = q.accepted_answers;
    if (q.type === 'numeric') { out.answer = q.answer; if (q.tolerance) out.tolerance = q.tolerance; if (q.unit) out.unit = q.unit; }
    // The line with each blank's answers in it, as the editor shows it.
    if (q.type === 'fill_blanks') out.blanks = joinBlanks(q.template, blankAnswersOf(q));
    if (ALLOWS.includes(q.type) && q.allowed) {
      if (q.allowed === 'custom') out.allowed_characters = q.allowed_chars || '';
      else if (FRIENDLY_ALLOWED[q.allowed]) out.allowed = FRIENDLY_ALLOWED[q.allowed];
    }
    if (q.type === 'long_answer') {
      if (q.content) out.starting_text = q.content;
      if (typeof q.answer === 'string' && q.answer.trim()) out.model_answer = q.answer;
    }
    if (q.type === 'code') { out.language = q.language || 'python'; if (q.content) out.starter_code = q.content; }
    if (q.type === 'attachment') { if (q.allowed_types?.length) out.allowed_types = q.allowed_types; if (q.max_size_mb) out.max_size_mb = q.max_size_mb; }
    if (q.explanation) out.explanation = q.explanation;
    // Images travel with the questions, so another course (or year) can import them too.
    const images = imageIdsOf([q]).map(figure).filter(Boolean);
    if (images.length) out.images = images;
    if (images.length && q.image_size) out.image_size = q.image_size;
    return out;
  }

  // One imported question, read leniently (other names for the same fields are understood).
  // Returns { q } or { error }, with an optional warning.
  function fromFriendly(raw) {
    if (typeof raw === 'string') raw = { question: raw };
    if (!raw || typeof raw !== 'object') return { error: 'not a question' };
    const pick = (...keys) => { for (const k of keys) if (raw[k] != null && raw[k] !== '') return raw[k]; return undefined; };
    const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
    const prompt = String(pick('question', 'prompt', 'text', 'title', 'stem', 'body') ?? '').trim();
    let rawOptions = pick('options', 'choices', 'alternatives');
    if (!rawOptions && Array.isArray(raw.answers) && raw.answers.some(a => a && typeof a === 'object')) rawOptions = raw.answers;
    const typeName = String(pick('type', 'kind', 'question_type') ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    // A pool item (from an exported exam): what it draws from the course's pool.
    if (typeName === 'pool') {
      const count = num(pick('count', 'questions', 'draw'));
      const points = num(pick('points', 'marks'));
      return { q: { type: 'pool', count: count != null && count >= 1 ? Math.min(100, Math.floor(count)) : 1, points: points != null && points >= 0 ? points : 1,
        modules: list(pick('modules', 'module')).map(m => String(m).trim()).filter(Boolean),
        kinds: list(pick('types', 'kinds')).map(t => TYPE_ALIASES[String(t).toLowerCase().replace(/[\s-]+/g, '_')]).filter(t => t && t !== 'text_only'),
        exclude: list(pick('exclude')).map(String) } };
    }
    let type = TYPE_ALIASES[typeName];
    // Blanks in a line ([[answer]]): fill in the blanks, also when named as a short answer.
    const blanksLine = pick('blanks', 'template', 'cloze', 'line');
    const hasBlanks = v => typeof v === 'string' && /\[\[.*?\]\]/.test(v);
    if ((!type || type === 'short_answer') && (hasBlanks(blanksLine) || (!blanksLine && hasBlanks(prompt) && !pick('accepted', 'accepted_answers')))) type = 'fill_blanks';
    if (!type) {
      if (rawOptions) type = 'multiple_select';
      else if (num(pick('answer', 'correct_answer', 'value')) != null && !Array.isArray(pick('answer'))) type = 'numeric';
      else if (pick('accepted', 'accepted_answers', 'answers')) type = 'short_answer';
      else if (pick('language', 'starter_code')) type = 'code';
      else type = 'long_answer';
    }
    // Images: data URLs (from an export), or ids of this course's images (another exam's).
    const images = list(pick('images', 'figures', 'image')).filter(v => typeof v === 'string' && (UUID.test(v) || IMPORT_IMAGE.test(v)));
    // Fill in the blanks given in the question's text: the text is the line.
    const blanksText = type === 'fill_blanks' ? String((hasBlanks(blanksLine) ? blanksLine : hasBlanks(prompt) ? prompt : blanksLine) ?? '') : '';
    const ownPrompt = type === 'fill_blanks' && blanksText === prompt ? '' : prompt;
    if (!ownPrompt && !images.length && !blanksText.trim()) return { error: 'no question text' };
    const q = { type, prompt: ownPrompt };
    const module = pick('module', 'chapter', 'topic');
    if (module != null && typeof module !== 'object') q.module = String(module).trim();
    const link = pick('link', 'linked', 'link_group', 'apart', 'group');
    if (link != null && typeof link !== 'object' && String(link).trim()) q.apart = String(link).trim();
    if (images.length) q.images = images;
    const size = String(pick('image_size', 'size') ?? '').toLowerCase();
    if (images.length && IMAGE_SIZES[size] && size !== 'medium') q.image_size = size;
    let warning = '';
    if (type !== 'text_only') {
      const points = num(pick('points', 'marks', 'score', 'max_points'));
      q.points = points != null && points >= 0 ? points : 1;
      const explanation = pick('explanation', 'feedback', 'solution', 'rationale');
      if (explanation) q.explanation = String(explanation).trim();
    }
    if (type === 'multiple_select') {
      let options = list(rawOptions);
      if (!options.length && /^(true_?false|boolean)$/.test(typeName)) options = ['True', 'False'];
      const flagged = [];
      options = options.map((o, i) => {
        if (o && typeof o === 'object') {
          if (o.correct || o.is_correct || o.isCorrect) flagged.push(i);
          return String(o.text ?? o.label ?? o.value ?? o.option ?? '').trim();
        }
        return String(o ?? '').trim();
      });
      // "A) Concrete", "B) Steel": drop the letters when every option has them in order.
      const lettered = options.length > 1 && options.every((o, i) => new RegExp(`^\\(?${String.fromCharCode(65 + i)}[.)]\\s+`, 'i').test(o));
      if (lettered) options = options.map(o => o.replace(/^\(?[a-z][.)]\s+/i, ''));
      const correct = new Set(flagged.map(i => options[i]));
      const index0 = pick('correct_index', 'correctIndex');
      list(index0).forEach(i => { if (options[Number(i)] != null) correct.add(options[Number(i)]); });
      list(pick('correct', 'correct_answers', 'correct_answer', 'answer', 'key')).forEach(c => {
        if (typeof c === 'number') { if (options[c - 1] != null) correct.add(options[c - 1]); return; } // 1 is the first option
        const text = String(c).trim();
        const exact = options.find(o => o === text) || options.find(o => o.toLowerCase() === text.toLowerCase());
        if (exact) return correct.add(exact);
        const letter = text.match(/^\(?([a-z])[.)]?(?:\s+(.*))?$/i);
        if (letter && options[letter[1].toUpperCase().charCodeAt(0) - 65] != null && (!letter[2] || lettered)) return correct.add(options[letter[1].toUpperCase().charCodeAt(0) - 65]);
        const stripped = text.replace(/^\(?[a-z][.)]\s+/i, '');
        const match = options.find(o => o.toLowerCase() === stripped.toLowerCase());
        if (match) correct.add(match);
      });
      // Each option's image, in its place: data URLs (from an export) or this course's image ids.
      const rawImages = list(pick('option_images', 'option_figures'));
      const imageAt = i => (typeof rawImages[i] === 'string' && (UUID.test(rawImages[i]) || IMPORT_IMAGE.test(rawImages[i])) ? rawImages[i] : null);
      const kept = options.map((o, i) => [o, imageAt(i)]).filter(([o]) => o);
      q.options = kept.map(([o]) => o);
      if (kept.some(([, image]) => image)) q.option_images = kept.map(([, image]) => image);
      q.correct_answers = q.options.filter(o => correct.has(o));
      // "other": true adds Other, where students write their own answer.
      const other = pick('other', 'allow_other', 'write_in');
      if (other === true || /^(true|yes|1)$/i.test(String(other ?? '').trim())) q.allow_other = true;
      if (q.options.length < 2) return { error: 'fewer than two options' };
      if (!q.correct_answers.length) warning = 'no correct option: tick it before saving';
    } else if (type === 'true_false') {
      const given = pick('answer', 'correct', 'correct_answer', 'key', 'value');
      const text = String(Array.isArray(given) ? given[0] : given ?? '').trim().toLowerCase();
      if (given === true || /^(true|t|yes|correct|1)$/.test(text)) q.answer = true;
      else if (given === false || /^(false|f|no|incorrect|0)$/.test(text)) q.answer = false;
      else warning = 'not said whether it is true or false: choose it before saving';
    } else if (type === 'short_answer') {
      const accepted = list(pick('accepted', 'accepted_answers', 'answers', 'answer', 'correct')).map(a => String(a).trim()).filter(Boolean);
      if (accepted.length) q.accepted_answers = accepted;
    } else if (type === 'numeric') {
      q.answer = num(pick('answer', 'correct', 'correct_answer', 'value'));
      const tolerance = num(pick('tolerance', 'tol', 'margin'));
      if (tolerance) q.tolerance = Math.abs(tolerance);
      const unit = pick('unit', 'units');
      if (unit) q.unit = String(unit).trim();
      if (q.answer == null) warning = 'no numeric answer: enter it before saving';
    } else if (type === 'fill_blanks') {
      const { template, answers } = parseBlanks(blanksText);
      if (!answers.length) return { error: 'no blanks: write each answer between [[ and ]]' };
      q.template = template;
      q.answer = answers;
      const open = answers.filter(a => !a.length).length;
      if (open) warning = `${open} blank${open === 1 ? ' has' : 's have'} no answer: graded by hand`;
    } else if (type === 'long_answer') {
      const content = pick('starting_text', 'content', 'template');
      if (content) q.content = String(content);
      // The model answer: what Autograde compares with.
      const model = pick('model_answer', 'model', 'sample_answer', 'answer');
      if (typeof model === 'string' && model.trim()) q.answer = model.trim();
    } else if (type === 'code') {
      const language = String(pick('language', 'lang') ?? 'python').toLowerCase().replace('c++', 'cpp').replace('c#', 'csharp');
      q.language = CODE_LANGUAGES[language] ? language : 'other';
      const code = pick('starter_code', 'code', 'template', 'content');
      if (code) q.content = String(code);
    } else if (type === 'attachment') {
      const types = pick('allowed_types', 'file_types', 'accept', 'extensions');
      const parsed = (Array.isArray(types) ? types : String(types ?? '').split(/[,\s]+/)).map(t => String(t).trim()).filter(Boolean).map(t => t.startsWith('.') ? t : `.${t}`);
      if (parsed.length) q.allowed_types = parsed;
      const size = num(pick('max_size_mb', 'max_size', 'max_mb'));
      if (size) q.max_size_mb = Math.round(size);
    }
    // What students may type: a named kind ("digits"), or a list of characters.
    if (ALLOWS.includes(type)) {
      const only = pick('allowed_characters', 'allowed_chars', 'only');
      const named = String(pick('allowed', 'allow') ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (typeof only === 'string' && only.trim()) Object.assign(q, { allowed: 'custom', allowed_chars: [...new Set(only.replace(/\s+/g, ''))].join('') });
      else if (ALLOWED_ALIASES[named]) q.allowed = ALLOWED_ALIASES[named];
      else if (named === 'any' || named === 'anything') { if (type === 'numeric') q.allowed = 'any'; }
      else if (named) Object.assign(q, { allowed: 'custom', allowed_chars: [...new Set(String(pick('allowed')).replace(/\s+/g, ''))].join('') });
      // A number question types numbers already (its default): "number" adds nothing.
      if (type === 'numeric' && q.allowed === 'number') delete q.allowed;
    }
    return { q, warning };
  }

  const IMPORT_IMAGE = /^data:image\/(png|jpeg|webp|gif|bmp);base64,/i;

  // An imported question's images (its own and its options') as ids: data URLs are scaled down
  // and saved for this course.
  // saved: images already saved in this import (data → id), so a figure several questions show
  // is stored once.
  async function importImages(q, saved = new Map()) {
    const save = async image => {
      if (!image || UUID.test(image)) return image || null;
      if (saved.has(image)) return saved.get(image);
      try { const id = await saveImage(await (await fetch(image)).blob()); saved.set(image, id); return id; }
      catch (error) { toast(`An imported image was skipped: ${error.message}`, 'err'); return null; }
    };
    if (q.images) {
      const ids = [];
      for (const image of q.images) { const id = await save(image); if (id) ids.push(id); }
      if (ids.length) q.images = ids; else delete q.images;
    }
    if (q.option_images) {
      const ids = [];
      for (const image of q.option_images) ids.push(await save(image));
      if (ids.some(Boolean)) q.option_images = ids; else delete q.option_images;
    }
    return q;
  }
  const newImagesOf = q => [...(q.images || []), ...(q.option_images || [])].some(v => v && !UUID.test(v));

  // Pasted text or a file: JSON, also inside ``` fences or after a sentence, as an object with
  // "questions" or as a bare list.
  // figures: a ZIP's images by file name (lower case), as data URLs; questions name them in
  // "images" and "option_images" (fig-1.png), and they are put in their places.
  function parseImport(text, figures = new Map()) {
    const source = String(text || '').trim();
    if (!source) return null;
    const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidates = [source, fenced?.[1]];
    const start = source.search(/[[{]/);
    if (start >= 0) candidates.push(source.slice(start, Math.max(source.lastIndexOf('}'), source.lastIndexOf(']')) + 1));
    let data;
    for (const c of candidates.filter(Boolean)) { try { data = JSON.parse(c); break; } catch { } }
    if (data === undefined) return { fatal: 'This is not JSON. Paste questions converted with the instructions below, or an export.' };
    const raw = Array.isArray(data) ? data : Array.isArray(data?.questions) ? data.questions : Array.isArray(data?.exam?.questions) ? data.exam.questions : null;
    if (!raw) return { fatal: 'No list of questions found in this JSON.' };
    const questions = [], problems = [], missing = new Set(), used = new Set();
    // A figure's file name becomes its image; one not in the ZIP is said, and left out.
    const figure = value => {
      if (typeof value !== 'string' || UUID.test(value) || IMPORT_IMAGE.test(value)) return value;
      const name = value.trim().split(/[\\/]/).pop().toLowerCase();
      if (figures.has(name)) { used.add(name); return figures.get(name); }
      if (/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name)) missing.add(value.trim());
      return value;
    };
    raw.forEach((item, i) => {
      if (item && typeof item === 'object') {
        item = { ...item };
        for (const key of ['images', 'figures', 'image', 'option_images', 'option_figures']) {
          if (Array.isArray(item[key])) item[key] = item[key].map(figure);
          else if (typeof item[key] === 'string') item[key] = figure(item[key]);
        }
      }
      const { q, error, warning } = fromFriendly(item);
      if (error) problems.push({ level: 'error', text: `Item ${i + 1} skipped: ${error}.` });
      else {
        questions.push(q);
        if (warning) problems.push({ level: 'warn', text: `Item ${i + 1}: ${warning}.` });
      }
    });
    if (missing.size) problems.push({ level: 'warn', text: `Not in the ZIP, so left out: ${[...missing].slice(0, 6).join(', ')}${missing.size > 6 ? ', …' : ''}. Choose the ZIP with the figures.` });
    return { questions, problems, figures: used.size };
  }

  // A ZIP from the conversion: its questions (the JSON in it, questions.json first), its
  // figures (PNG, JPEG, WebP; an SVG is drawn on white as a PNG) and any notes (.txt, .md).
  async function readImportZip(file) {
    await loadScript(LIBS.jszip);
    const zip = await window.JSZip.loadAsync(file);
    const figures = new Map(), notes = [];
    let json = null, jsonName = '';
    const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || /(^|\/)(__MACOSX|\.)/.test(entry.name)) continue;
      const name = entry.name.split('/').pop(), lower = name.toLowerCase(), ext = lower.split('.').pop();
      if (ext === 'json' && (!json || lower === 'questions.json')) { json = await entry.async('string'); jsonName = name; }
      else if (types[ext]) figures.set(lower, await dataUrlOf(new Blob([await entry.async('uint8array')], { type: types[ext] })));
      else if (ext === 'svg') {
        try { figures.set(lower, await svgToPng(await entry.async('string'))); } catch { }
      } else if (ext === 'txt' || ext === 'md') notes.push({ name, text: (await entry.async('string')).trim() });
    }
    return { json, jsonName, figures, notes: notes.filter(n => n.text) };
  }
  const dataUrlOf = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('it could not be read'));
    reader.readAsDataURL(blob);
  });
  async function svgToPng(svg) {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('not an image')); img.src = url; });
      const width = img.naturalWidth || 1200, height = img.naturalHeight || 800;
      const scale = Math.max(1, 1600 / width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // What the import leaves out but may be wanted (information items, for the pool; the notes a
  // conversion wrote), each with Copy, to put where it belongs by hand.
  function leftOutHtml(items) {
    if (!items.length) return '';
    return `<div class="qi-left-out"><p class="qi-left-out-head"><i class="fa-solid fa-clipboard" aria-hidden="true"></i>Not imported: copy what you need</p>
      ${items.map((item, i) => `<div class="qi-left-out-item"><div class="qi-left-out-text" id="qi-left-${i}">${xh(item.text)}</div>
        <button type="button" class="btn-sm btn-secondary" data-copy-left="${i}"><i class="fa-solid fa-copy" aria-hidden="true"></i>Copy</button></div>`).join('')}</div>`;
  }

  // The instructions to convert another exam (or course material) with an AI: the format, with
  // figures taken from the material or drawn in its style, all in one ZIP (questions.json and
  // fig-1.png…) that Import takes as it is. For the pool, questions only: what is not a question
  // is written apart, to copy by hand.
  function convertInstructions(toPool) {
    const sample = [
      `    { "type": "multiple_choice", "points": 2, "question": "Which material is strongest in tension?", "options": ["Concrete", "Steel", "Timber"], "correct": ["Steel"], "explanation": "Optional, notes for the grader." }`,
      `    { "type": "multiple_choice", "points": 2, "question": "Which section matches the plan? [See Fig. 1]", "images": ["fig-1.png"], "options": ["Fig. 2", "Fig. 3", "Fig. 4"], "option_images": ["fig-2.png", "fig-3.png", "fig-4.png"], "correct": ["Fig. 3"] }`,
      `    { "type": "true_false", "points": 1, "question": "Concrete is strong in compression.", "answer": true }`,
      `    { "type": "short_answer", "points": 1, "question": "What is the SI unit of stress?", "accepted": ["Pa", "Pascal", "N/m²"] }`,
      `    { "type": "numeric", "points": 3, "question": "Find the reaction at support A of the beam. [See Fig. 5]", "images": ["fig-5.png"], "answer": 12.5, "tolerance": 0.1, "unit": "kN", "allowed": "number" }`,
      `    { "type": "fill_blanks", "points": 3, "question": "Balance the equation.", "blanks": "[[2]]H~2~ + [[1]]O~2~ → [[2]]H~2~O", "allowed": "digits" }`,
      `    { "type": "fill_blanks", "points": 2, "question": "Solve for the unknowns.", "blanks": "2x + y = [[7]]\\nx − y = [[-1]]", "allowed": "number" }`,
      `    { "type": "fill_blanks", "points": 4, "question": "Find the inverse of A.", "blanks": "A^-1^ =\\n[[1]] & [[-2]]\\n[[0]] & [[1]]", "allowed": "number" }`,
      `    { "type": "long_answer", "points": 5, "question": "Explain the difference between ductile and brittle failure.", "model_answer": "Optional: what a full answer says." }`,
      `    { "type": "code", "points": 4, "question": "Write a function area(r) that returns a circle's area.", "language": "python", "starter_code": "def area(r):\\n    pass" }`,
      `    { "type": "file", "points": 5, "question": "Upload your hand calculations.", "allowed_types": [".pdf"], "max_size_mb": 10 }`,
      ...(toPool ? [] : [`    { "type": "text", "question": "Part B: answer the questions below. (Instructions and headings; not graded.)" }`]),
    ];
    return `Convert the exam or course material I give you into questions for ${toPool ? 'the question pool of' : ''} Syllabase${toPool ? ', an online exam system: the pool holds a course\'s questions, and each exam draws some of them for every student' : ', an online exam system'}.

Reply with one ZIP file, questions.zip, holding:
- questions.json: the questions, in exactly the shape below;
- the figures, as PNG files named fig-1.png, fig-2.png, … in the order the questions use them;${toPool ? `
- left-out.txt: anything from the material you did not turn into a question that I may want to keep (instructions, a heading, a passage), as plain text, so I can copy it by hand.` : ''}
If you cannot make files, reply with the JSON only${toPool ? ', then what you left out as plain text under a line "Left out:"' : ', with no other text'}, and write [See Fig. N: what it shows] where a figure belongs.

{
  "format": "syllabase-questions",
  "version": 1,
  "questions": [
${sample.join(',\n')}
  ]
}

Rules:
- Keep the original wording, numbers and order.
- Maths in LaTeX between $ signs, in questions and options alike: $\\sigma = \\frac{F}{A}$ in the line; $$…$$ set apart, on a line of its own, for matrices ($$\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}$$), determinants (vmatrix), systems of equations ($$\\begin{cases} 2x + y = 5 \\\\ x - y = 1 \\end{cases}$$) and long formulas. Chemistry with \\ce: $\\ce{H2SO4}$, $\\ce{2H2 + O2 -> 2H2O}$, $\\ce{SO4^2-}$. A dollar sign as such is \\$. In the JSON, every backslash is written twice.
- "correct" lists the right option(s), copied exactly from "options". Leave labels like "a)" out of the options.
- Add "other": true to a multiple-choice question whose last option asks students to write their own answer (e.g. "Other: ____"), and leave that option out of "options".
- Use "true_false" for true-or-false statements, with "answer": true or false.
- Use "numeric" when the answer is one number. "tolerance" is how far off an answer may be (leave it out for exact answers).
- "accepted" lists acceptable short answers; leave it out when any wording may be right.
- Use "fill_blanks" when students fill in boxes inside a given line: the coefficients of a chemical equation to balance (instead of asking for "4, 2, 4"), the missing terms of an equation, the entries of a matrix or a table. "blanks" is that line with each blank's answer between [[ and ]]: [[2]]. Several right answers: [[2|two]]; [[]] for one graded by hand. A matrix or a table: a row a line ("\\n" in the JSON), the cells separated by &; a line ending in "=" just before it (e.g. "A^-1^ =") stays beside it. Never put a blank inside $…$: write chemistry and formulas around blanks with ~ and ^ (H~2~O, x^2^). "question" says what to do ("Balance the equation."). Each blank is worth the same share of the points.
- "allowed" (optional) limits what students can type in a short_answer, numeric or fill_blanks answer: "digits", "number" (digits, sign, decimal point, fraction bar, e), "letters" or "letters_and_digits"; or "allowed_characters": "0123456789+-" for exactly those characters. Use it when the answer is clearly of that kind (coefficients: "digits").
${toPool ? `- Questions only: no "text" items. Leave out headings, part titles and general instructions ("Answer all questions", "Part B"). Each question must make sense on its own, in any order and without the others: when questions share a passage, data or a figure, put it in each of those questions (repeat it, and list the same figure in each). Write whatever you left out in left-out.txt.` : `- Use "text" for instructions, reading passages and section headings.`}
- "points" are the question's points (1 when the exam doesn't say). "explanation" is optional, for the grader only.
- "module" (optional) is the chapter or module a question belongs to, when the material says so.
${toPool ? `- "link" (optional) gives questions that are alike, or that give each other away, the same name, e.g. "link": "A": a student then gets one of them at most.
` : ''}- Formatting in question text: **bold**, *italic*, __underline__, m^2^ (superscript), H~2~O (subscript), \`code\`; lines starting with "- " make a bulleted list, "1. " a numbered one. Keep the original's formatting this way; don't add any of your own.

Figures:
- Take every figure a question needs from the material (a drawing, a plan, a section, a graph, a diagram), cropped to the figure alone, as a PNG on a white background, at least 1200 px wide. Leave out page numbers, captions and anything around it.
- Where an exercise would be clearer with a figure the material does not have, draw one in the same style as the material's figures (line weights, lettering, labels, hatching, black on white). Show only what the question gives; never a value that gives the answer away.
- List a question's figures in "images" (their file names), and say in its text where each belongs: [See Fig. N].
- An option can be a figure: list the files in "option_images", in the options' order (null for an option without one), and name such options by their figure, e.g. "Fig. 3".
- Number figures from 1 in the order they are used; the number in fig-N.png and in [See Fig. N] is the same. A figure used again keeps its number.`;
  }

  // Export (an exam's questions, or the pool): one ZIP in the conversion's shape, questions.json
  // and its figures, fig-1.png… in the order the questions first use them (one file for an image
  // used again), named in "images" and "option_images". Import takes it as it is, in another
  // course or year, with the modules and links.
  async function exportQuestions(exam, questions) {
    const header = COURSE_HEADERS.get(JSON.stringify([EX.course, EX.isArchive])) || {};
    // Links get short names, A, B… AA, in the order they first come.
    const linked = new Map(), counts = new Map();
    questions.forEach(q => { if (q.apart) counts.set(q.apart, (counts.get(q.apart) || 0) + 1); });
    const letters = n => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
    const linkName = apart => (counts.get(apart) > 1 ? (linked.get(apart) || linked.set(apart, letters(linked.size)).get(apart)) : undefined);
    const figures = new Map(); // image id → file name
    let missing = 0;
    const figureName = id => {
      const data = EX.images[id];
      if (!data) { missing++; return null; }
      if (!figures.has(id)) {
        const type = (String(data).match(/^data:image\/([a-z+]+)/i)?.[1] || 'png').toLowerCase();
        figures.set(id, `fig-${figures.size + 1}.${type === 'jpeg' ? 'jpg' : type}`);
      }
      return figures.get(id);
    };
    const data = { format: 'syllabase-questions', version: 1, source: [header.code || EX.course, examTitle(exam)].filter(Boolean).join(' '),
      exported: new Date().toISOString().slice(0, 10), questions: questions.map(q => toFriendly(q, linkName, figureName)) };
    try {
      await loadScript(LIBS.jszip);
      const zip = new window.JSZip();
      zip.file('questions.json', JSON.stringify(data, null, 2));
      for (const [id, name] of figures) {
        const source = EX.images[id];
        if (source.startsWith('data:')) zip.file(name, source.slice(source.indexOf(',') + 1), { base64: true });
        else zip.file(name, await (await fetch(source)).blob());
      }
      saveBlob(await zip.generateAsync({ type: 'blob' }), `${exam.file ? fileTitle(exam.file) : fileTitle(examTitle(exam), 'Questions')}.zip`);
    } catch (error) {
      return toast('Export failed: ' + error.message, 'err');
    }
    toast(`Exported ${questions.length} question${questions.length === 1 ? '' : 's'}${figures.size ? ` with ${figures.size} figure${figures.size === 1 ? '' : 's'}` : ''}`
      + (missing ? `; ${missing} image${missing === 1 ? '' : 's'} could not be loaded and ${missing === 1 ? 'is' : 'are'} left out` : ''), missing ? 'err' : 'ok');
  }

  // exam null: into the question pool, which takes questions only (no information or pool
  // items, no points), in the module chosen here or the one the file names.
  function openImport(exam) {
    const toPool = !exam;
    const others = EX.data.exams.filter(e => e.id !== exam?.id && (e.questions || []).some(q => !toPool || (!isPoolItem(q) && q.type !== 'text_only')));
    const shownType = q => (isPoolItem(q) ? { icon: POOL_ICON, label: 'From the pool' } : QUESTION_TYPES[q.type]);
    const ov = overlay('q-import');
    ov.title(toPool ? 'Import questions into the pool' : 'Import questions');
    ov.body.innerHTML = `
      <div class="form-group"><label class="form-label" for="qi-text">Paste questions <span class="label-note">JSON, converted or exported</span></label>
        <textarea id="qi-text" class="qi-text" rows="8" spellcheck="false"></textarea>
        <div class="qi-file-row"><input type="file" id="qi-file" accept=".zip,application/zip,.json,application/json,.txt,text/plain" hidden>
          <button type="button" class="btn-sm btn-secondary qi-file" id="qi-file-choose"><i class="fa-solid fa-folder-open" aria-hidden="true"></i>Choose a file</button>
          <span class="form-hint" id="qi-file-note">An exported or converted ZIP (questions and figures), or a .json file.</span></div></div>
      ${others.length ? `<div class="form-group"><label class="form-label" for="qi-exam">Or copy them from ${toPool ? 'an exam' : 'another exam'} of this course</label>
        <select id="qi-exam"><option value="">Choose an exam</option>${others.map(e => `<option value="${x(e.id)}">${x(examTitle(e))} (${questionCount(e.questions)})</option>`).join('')}</select></div>` : ''}
      ${toPool ? `<div class="form-group"><label class="form-label" for="qi-module">Module</label>
        <select id="qi-module"><option value="@file">As the file says (else ${x(NO_MODULE.toLowerCase())})</option>${poolGroupModules().map(m => `<option value="${x(m)}">${x(moduleLabel(m))}</option>`).join('')}</select></div>` : ''}
      <div class="qi-claude">
        <i class="fa-solid fa-file-lines" aria-hidden="true"></i>
        <div><p><strong>Questions from another exam${toPool ? ' or from course material' : ''}?</strong> Give an AI these instructions and the file: it returns a ZIP to choose above.</p>
          <button type="button" class="btn-sm btn-secondary" id="qi-copy"><i class="fa-solid fa-copy"></i> Copy instructions</button></div>
      </div>
      <div id="qi-preview" class="qi-preview" aria-live="polite"></div>
      <div class="qi-mode" id="qi-mode" hidden>
        <label class="exam-inline-check"><input type="radio" name="qi-mode" value="append" checked> Add ${toPool ? 'to' : 'after'} the current questions</label>
        <label class="exam-inline-check"><input type="radio" name="qi-mode" value="replace"> Replace the current questions</label>
      </div>`;
    ov.foot.innerHTML = `<button class="btn-sm btn-green" type="button" id="qi-go" disabled><i class="fa-solid fa-file-import" style="margin-right:5px"></i>Import</button>`;
    let parsed = null;
    // A chosen ZIP's figures and notes, for the JSON in it or pasted after it.
    let pkg = { figures: new Map(), notes: [] };
    const show = result => {
      // The pool takes questions only: information items are left out, their text kept to
      // copy by hand, and so are pool items.
      let leftOut = [...pkg.notes];
      if (toPool && result?.questions) {
        const texts = result.questions.filter(q => q.type === 'text_only');
        const pooled = result.questions.filter(isPoolItem).length;
        leftOut = [...texts.map(q => ({ text: q.prompt })).filter(t => String(t.text || '').trim()), ...leftOut];
        result = { ...result, questions: result.questions.filter(q => !isPoolItem(q) && q.type !== 'text_only'),
          problems: [...(result.problems || []),
            ...(texts.length ? [{ level: 'warn', text: `${texts.length} information item${texts.length === 1 ? '' : 's'} not imported: the pool takes questions only. ${texts.length === 1 ? 'Its text is' : 'Their text is'} below, to copy into the questions that need it.` }] : []),
            ...(pooled ? [{ level: 'warn', text: `${pooled} pool item${pooled === 1 ? '' : 's'} left out.` }] : [])] };
      }
      parsed = result;
      const preview = document.getElementById('qi-preview');
      document.getElementById('qi-go').disabled = !result?.questions?.length;
      document.getElementById('qi-mode').hidden = !result?.questions?.length || !questionCards().length;
      if (!result) { preview.innerHTML = ''; return; }
      if (result.fatal) { preview.innerHTML = `<p class="exam-error">${x(result.fatal)}</p>`; return; }
      const counts = {};
      result.questions.forEach(q => { counts[q.type] = (counts[q.type] || 0) + 1; });
      preview.innerHTML = `<p class="qi-summary"><strong>${result.questions.length}</strong> question${result.questions.length === 1 ? '' : 's'} ready: ${Object.keys(counts).map(t => `${counts[t]} ${x((t === 'pool' ? 'from the pool' : QUESTION_TYPES[t].label).toLowerCase())}`).join(', ')}${result.figures ? `, with ${result.figures} figure${result.figures === 1 ? '' : 's'}` : ''}</p>
        <ol class="qi-list">${result.questions.map(q => `<li><i class="${shownType(q).icon}" aria-hidden="true"></i><span>${isPoolItem(q) ? x(`${poolCount(q)} drawn: ${poolSummary({ kinds: q.kinds || [], modules: q.modules || [] })}`) : formatQuestionText.inline(q.prompt.split('\n')[0].replace(/^\s*([-•]|\d+[.)])\s+/, ''))}</span>${toPool && q.module ? `<em>${x(q.module)}</em>` : !toPool && q.type !== 'text_only' ? `<em>${fmt(isPoolItem(q) ? poolCount(q) * (num(q.points) ?? 0) : q.points)} pt</em>` : ''}</li>`).join('')}</ol>
        ${result.problems.length ? `<ul class="qi-problems">${result.problems.map(p => `<li class="qi-${p.level}">${x(p.text)}</li>`).join('')}</ul>` : ''}
        ${leftOutHtml(leftOut)}`;
      preview.querySelectorAll('[data-copy-left]').forEach(btn => {
        btn.onclick = async () => {
          try { await navigator.clipboard.writeText(leftOut[Number(btn.dataset.copyLeft)].text); btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i>Copied'; }
          catch { toast('Could not copy', 'err'); }
        };
      });
    };
    const text = document.getElementById('qi-text');
    text.oninput = () => { const examSelect = document.getElementById('qi-exam'); if (examSelect) examSelect.value = ''; show(parseImport(text.value, pkg.figures)); };
    document.getElementById('qi-file-choose').onclick = () => document.getElementById('qi-file').click();
    document.getElementById('qi-file').onchange = async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const note = document.getElementById('qi-file-note');
      // A ZIP: its questions and figures; one with figures only goes with the JSON pasted.
      if (/\.zip$/i.test(file.name) || /zip/.test(file.type)) {
        note.textContent = `Reading ${file.name}…`;
        try {
          const read = await readImportZip(file);
          pkg = { figures: read.figures, notes: read.notes.map(n => ({ text: n.text })) };
          note.textContent = `${file.name}: ${read.json ? 'the questions' : 'no questions file'}${read.figures.size ? `, ${read.figures.size} figure${read.figures.size === 1 ? '' : 's'}` : ''}${read.json ? '' : ': paste the questions above'}.`;
          if (read.json) text.value = read.json;
        } catch (error) {
          note.textContent = `${file.name} could not be read: ${error.message}`;
          return;
        }
      } else {
        text.value = await file.text();
        note.textContent = file.name;
      }
      text.oninput();
    };
    document.getElementById('qi-exam')?.addEventListener('change', e => {
      const from = examById(e.target.value);
      text.value = '';
      show(from ? { questions: JSON.parse(JSON.stringify(from.questions)), problems: [] } : null);
      if (from) loadImages(from); // the same course's images, shown once imported
    });
    document.getElementById('qi-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(convertInstructions(toPool)); toast('Instructions copied', 'ok'); }
      catch { toast('Could not copy', 'err'); }
    };
    document.getElementById('qi-go').onclick = async () => {
      if (!parsed?.questions?.length) return;
      const replace = document.querySelector('input[name="qi-mode"]:checked')?.value === 'replace' && questionCards().length;
      if (replace && !(await confirmDialog(`Replace the ${questionCards().length} current questions with the ${parsed.questions.length} imported ones?`, { title: 'Replace Questions', okLabel: 'Replace', danger: true }))) return;
      const go = document.getElementById('qi-go');
      const withImages = parsed.questions.filter(newImagesOf).length;
      if (withImages) {
        go.disabled = true;
        go.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Adding images…';
      }
      const questions = [];
      const saved = new Map();
      for (const q of parsed.questions) questions.push(await importImages(q, saved));
      if (replace) questionCards().forEach(card => card.remove());
      const many = questions.length + questionCards().length > 4;
      // Into the pool: each into its module (the one chosen, else the file's, added when the pool
      // has no such module); copied from an exam, a question is new to the pool (a new id),
      // without points.
      const chosen = document.getElementById('qi-module')?.value;
      // The file's links (its own names) become new links of the pool, so they never join
      // links the pool has already; a name only one question has links nothing.
      const named = new Map();
      questions.forEach(q => { if (q.apart) named.set(q.apart, (named.get(q.apart) || 0) + 1); });
      const links = new Map();
      const linkOf = name => (name && named.get(name) > 1 ? (links.get(name) || links.set(name, newQuestionId()).get(name)) : undefined);
      const added = questions.map(q => {
        let card;
        if (toPool) {
          const module = chosen !== '@file' ? chosen : String(q.module || '').trim();
          ensureGroup(module);
          const { points, ...rest } = q;
          card = questionCard({ ...rest, id: newQuestionId(), module, apart: linkOf(q.apart) }, { collapsed: many, pool: true });
          groupList(module).appendChild(card);
          syncCardModule(card);
        } else {
          card = makeCard(q, { collapsed: many });
          document.getElementById('qe-list').appendChild(card);
        }
        card.classList.add('is-new');
        return card;
      });
      markDirty();
      refreshQuestions();
      if (added[0]) revealPoolCard(added[0]);
      ov.close();
      if (added[0]) bringIntoView(added[0]);
      setTimeout(() => added.forEach(c => c.classList.remove('is-new')), 2500);
      toast(`Imported ${added.length} question${added.length === 1 ? '' : 's'}. Save to keep them.`, 'ok');
    };
    ov.open();
    setTimeout(() => text.focus(), 60);
  }


  // ════════════════════════════════════════════════════════════════════════
  // Submissions and grading (inside the Exams tab)
  // ════════════════════════════════════════════════════════════════════════

  // While a view loads: its bar, and a placeholder that says what is coming.
  function loadingHtml(exam, view, text) {
    return `<div class="section-topbar" data-no-dirty>
        ${exam ? examNavHtml(exam, view) : listNavHtml('pool') || '<div class="add-bar bar-nav"><button type="button" class="btn-sm btn-secondary" data-exam-nav="list"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> All exams</button></div>'}
      </div>
      <div class="exam-loading" role="status" aria-live="polite">
        <p class="exam-loading-text"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>${x(text)}</p>
        ${'<div class="skeleton exam-loading-row"></div>'.repeat(6)}
      </div>`;
  }

  async function showSubmissions(examId, body = document.getElementById('section-body')) {
    const exam = examById(examId);
    if (!exam) return;
    const again = EX.examId === examId && EX.view === 'submissions' && !!body.querySelector('#roster-rows');
    if (!again) {
      Object.assign(EX, { subFilter: 'all', subQuery: '', subSort: null, subGroup: '' });
      FILTERED.roster.clear();
      _rosterSel.clear();
      body.innerHTML = loadingHtml(exam, 'grades', 'Loading the submissions…');
    } else {
      body.setAttribute('aria-busy', 'true');
    }
    EX.view = 'submissions';
    EX.examId = examId;
    body.onclick = onExamsClick;
    body.onchange = onRosterChange;
    body.oninput = onRosterInput;
    body.onkeydown = onRosterKeydown;
    body.onpaste = body.ondragover = body.ondragleave = body.ondrop = null;
    try {
      const [subs, attempts] = await Promise.all([rpc('exam_submissions', { p_exam_id: examId }),
        rpc('exam_attempts', { p_exam_id: examId }).catch(() => []), loadImages(exam)]);
      EX.submissions = subs;
      EX.attempts = attempts || [];
    } catch (error) {
      toast(error.message, 'err');
      EX.submissions = [];
      EX.attempts = [];
    }
    body.removeAttribute('aria-busy');
    if (S.section !== 'exams' || EX.examId !== examId || EX.view !== 'submissions') return;
    renderSubmissions(body, exam);
    watchRoster(exam);
    // The figures of what students drew from the pool, for grading: meanwhile, not in the way.
    if (hasPool(exam.questions)) loadImages(exam, EX.submissions);
  }

  // While the exam is open (and for 15 minutes after), the list refreshes itself: every 10
  // seconds who is taking it and what their page has recorded (leaving the page and the rest:
  // the Integrity column, as it happens), every 30 the submissions. Not while a menu or dialog
  // is open, a grade is typed, or the page is hidden; drawn again only when something changed.
  let _rosterWatch = null;
  function watchRoster(exam) {
    clearInterval(_rosterWatch);
    const live = () => {
      const start = Date.parse(exam.starts_at), end = Date.parse(exam.ends_at), now = Date.now();
      return !paperExam(exam) && start <= now && now < end + 15 * 60000;
    };
    if (!live()) return;
    let tick = 0;
    _rosterWatch = setInterval(async () => {
      if (S.section !== 'exams' || EX.view !== 'submissions' || EX.examId !== exam.id || !live()) { clearInterval(_rosterWatch); return; }
      if (document.hidden || document.querySelector('.row-menu-list:not([hidden]), .col-filter, .modal-overlay.open') || document.activeElement?.matches('#roster-rows input')) return;
      const all = ++tick % 3 === 0;
      try {
        const [subs, attempts] = await Promise.all([all ? rpc('exam_submissions', { p_exam_id: exam.id }) : EX.submissions, rpc('exam_attempts', { p_exam_id: exam.id }).catch(() => EX.attempts)]);
        if (EX.view !== 'submissions' || EX.examId !== exam.id) return;
        const same = !all && JSON.stringify(attempts || []) === JSON.stringify(EX.attempts || []);
        EX.submissions = subs;
        EX.attempts = attempts || [];
        if (same) return;
        renderRosterRows(exam);
        updateRosterCounts(exam);
      } catch { /* the next time */ }
    }, 10000);
  }

  // ── The grading page: everyone who should take the exam ──
  // Each student on the class list (or each exam code, for anonymous exams) is a row, whether
  // they submitted or not, with how far they got; then submissions of anyone since removed from
  // the list. An exam held on paper (no questions) has a grade field in each row instead.
  const paperExam = exam => !(exam.questions || []).length;
  const _rosterSel = new Set(); // Selected rows' keys
  let _rosterAnchor = null;     // Where a Shift-click range starts
  const ROSTER_STATES = {
    submitted: { label: 'To grade', filter: 'to-grade' }, partial: { label: 'Partly graded', filter: 'to-grade' },
    graded: { label: 'Graded', filter: 'graded' }, manual: { label: 'No submission', filter: 'none' },
    taking: { label: 'Taking it now', filter: 'none' }, started: { label: 'Started', filter: 'none' }, none: { label: 'No submission', filter: 'none' },
  };

  function rosterOf(exam) {
    const anonymous = signInOf(exam) === 'anonymous';
    const keyOf = s => (anonymous ? s.exam_code : s.student_no);
    const subs = new Map(EX.submissions.map(s => [keyOf(s), s]));
    const attempts = new Map((EX.attempts || []).map(a => [a.who, a]));
    // In turns: the sitting each takes it in (an exam code: the one it started in).
    const rows = anonymous
      ? EX.data.codes.filter(code => takesCode(exam, code)).map(code => ({ key: code, code, sub: subs.get(code) || null, attempt: attempts.get(`code:${code}`) || null,
        sitting: codeSitting(exam, code, attempts.get(`code:${code}`)) }))
      : EX.data.students.filter(st => takesExam(exam, st)).map(st => ({ key: studentKey(st), student: st, sub: subs.get(studentKey(st)) || null, attempt: attempts.get(studentKey(st)) || null,
        sitting: studentSitting(exam, st), moved: !!exam.group_plan?.moves?.[st.id] }));
    const listed = new Set(rows.map(r => r.key));
    for (const s of EX.submissions) {
      const key = keyOf(s);
      if (listed.has(key)) continue;
      rows.push(anonymous ? { key, code: key, sub: s, attempt: attempts.get(`code:${key}`) || null, offList: true }
        : { key, student: { full_name: s.student_name, student_no: s.student_no, email: s.student_email }, sub: s, attempt: attempts.get(key) || null, offList: true });
    }
    rows.forEach((r, i) => { r.n = i + 1; r.state = rowStateOf(r); });
    return rows;
  }

  function rowStateOf(r) {
    const s = r.sub;
    if (s) {
      if (s.status === 'graded') return 'graded';
      if (s.source === 'manual') return 'manual';
      return Number.isFinite(parseFloat(s.grades?.totalScore)) ? 'partial' : 'submitted';
    }
    if (r.attempt?.live) return 'taking';
    return r.attempt ? 'started' : 'none';
  }

  // The filters: everyone, those left to grade, the graded, those without a submission, and
  // two things to look at: late submissions and leaving the page.
  const ROSTER_FILTERS = [
    ['all', 'All', () => true],
    ['to-grade', 'To grade', r => ROSTER_STATES[r.state].filter === 'to-grade'],
    ['graded', 'Graded', r => r.state === 'graded'],
    ['none', 'No submission', r => !r.sub || r.sub.source === 'manual'],
    ['late', 'Late', r => !!r.sub?.late],
    ['left', 'Left the page', r => { const rec = recordOf(examById(EX.examId), r); return !!rec && leavesOf(rec.a, rec.review).count > 0; }],
  ];
  const PAPER_FILTERS = [
    ['all', 'All', () => true],
    ['graded', 'Graded', r => r.state === 'graded'],
    ['to-grade', 'Not graded yet', r => r.state !== 'graded'],
  ];
  const rosterFilters = exam => (paperExam(exam) ? PAPER_FILTERS : ROSTER_FILTERS);
  const rosterText = r => [r.code, r.student?.full_name, r.student?.student_no, r.student?.email, r.student?.note].filter(Boolean).join(' ').toLowerCase();

  // Those that the filters above the list, the group and the search leave.
  function listedRows(exam, rows = rosterOf(exam)) {
    const test = (rosterFilters(exam).find(f => f[0] === EX.subFilter) || rosterFilters(exam)[0])[2];
    return rows.filter(r => test(r) && inChosenGroup(exam, r) && searchFinds(rosterText(r), EX.subQuery));
  }
  // Then the filters in the heads, sorted.
  const visibleRows = (exam, rows = rosterOf(exam)) => sortRows(listedRows(exam, rows).filter(r => FILTERED.roster.test(r)), EX.subSort, ROSTER_SORTS);

  // Sorting by a column's header (again: the other way; # goes back to the list's order). Empty
  // values stay last either way; ties keep the list's order. Previous and Next follow it.
  const gradeShare = g => (g && Number.isFinite(parseFloat(g.totalScore)) && parseFloat(g.maxScore) > 0 ? parseFloat(g.totalScore) / parseFloat(g.maxScore) : null);
  const ROSTER_SORTS = {
    name: r => (r.code || r.student?.full_name || r.student?.email || '').toLowerCase(),
    submitted: r => (r.sub && r.sub.source !== 'manual' && r.sub.submitted_at ? Date.parse(r.sub.submitted_at) : null),
    grade: r => gradeShare(r.sub?.grades),
    integrity: r => { const rec = recordOf(examById(EX.examId), r); return rec ? leavesOf(rec.a, rec.review).seconds : null; },
  };
  function sortRows(list, sort, keys) {
    const value = sort && keys[sort.key];
    if (!value) return list;
    return list.map((item, i) => [item, value(item), i]).sort(([, a, i], [, b, j]) => {
      if (a == null || b == null) return a == null && b == null ? i - j : a == null ? 1 : -1;
      return (typeof a === 'string' ? a.localeCompare(b, undefined, { numeric: true }) : a - b) * sort.dir || i - j;
    }).map(([item]) => item);
  }
  const nextSort = (sort, key) => (!key ? null : sort?.key === key ? { key, dir: -sort.dir } : { key, dir: key === 'name' ? 1 : -1 });
  function sortHeadHtml(attr, key, label, sort, title = 'Sort') {
    const on = sort?.key === key;
    return `<button type="button" class="th-sort${on ? ' is-on' : ''}" ${attr}="${x(key)}" title="${x(title)}">${label}<i class="fa-solid ${on ? (sort.dir > 0 ? 'fa-arrow-up-short-wide' : 'fa-arrow-down-wide-short') : 'fa-sort'}" aria-hidden="true"></i></button>`;
  }
  const ariaSort = (sort, key) => (sort?.key === key ? ` aria-sort="${sort.dir > 0 ? 'ascending' : 'descending'}"` : '');

  // The searches: every word typed, in any order, capitals and accents aside ("mehilli iris"
  // finds Iris Mëhilli).
  const foldText = v => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  function searchFinds(text, query) {
    const words = foldText(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const folded = foldText(text);
    return words.every(w => folded.includes(w));
  }

  // ── Filters in the tables' heads ──
  // A funnel beside a column's name opens what that column has, with how many rows each: ticked,
  // only those show (several in one list: any of them; in two lists: both). A table gives its
  // lists by column ({ id, label, order, blank: how an empty value reads }), a row's values in a
  // list, its rows before these filters, and how it redraws.
  function headFilters({ lists, values, rows, redraw }) {
    const chosen = new Map(); // a list's id → the values ticked ('' for the empty one)
    const valuesOf = (id, row) => {
      const found = [values(id, row)].flat().map(v => String(v ?? '').trim()).filter(Boolean);
      return found.length ? found : [''];
    };
    return {
      chosen, lists, rows, redraw, valuesOf,
      on: col => (col == null ? chosen.size > 0 : lists(col).some(l => chosen.has(l.id))),
      test: (row, except = null) => [...chosen].every(([id, set]) => id === except || valuesOf(id, row).some(v => set.has(v))),
      toggle(id, value, on) {
        const set = chosen.get(id) || new Set();
        if (on) set.add(value); else set.delete(value);
        if (set.size) chosen.set(id, set); else chosen.delete(id);
      },
      clear: col => (col == null ? chosen.clear() : lists(col).forEach(l => chosen.delete(l.id))),
    };
  }
  const FILTERED = {}; // The lists that draw their own rows: students, roster, stats
  function filtersOf(el) {
    const table = el.closest('table');
    return table?.tHead?.matches('[data-own-heads]') ? ownTable(table).filters : FILTERED[el.dataset.filterTable];
  }
  const filterHeadHtml = (table, col, label) => `<button type="button" class="th-filter${FILTERED[table]?.on(col) ? ' is-on' : ''}" data-col-filter="${x(col)}" data-filter-table="${table}"
    aria-haspopup="dialog" aria-expanded="false" title="Filter" aria-label="Filter by ${x(label)}"><i class="fa-solid fa-filter" aria-hidden="true"></i></button>`;
  const noMatchHtml = (table, text = 'Nobody matches the filters.') => `${text} <button type="button" class="exam-link-btn" data-clear-filters data-filter-table="${table}">Clear filters</button>`;
  // After a filter changed: the rows again, and which funnels are on.
  function applyFilters(filters) {
    filters.redraw();
    document.querySelectorAll('.th-filter').forEach(b => b.classList.toggle('is-on', !!filtersOf(b)?.on(b.dataset.colFilter)));
  }

  let _filterBox = null; // The one open: { box, button, filters, col }
  function openFilter(button) {
    const filters = filtersOf(button);
    if (!filters) return;
    const box = document.createElement('div');
    box.className = 'col-filter';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', button.getAttribute('aria-label') || 'Filter');
    document.body.appendChild(box);
    _filterBox = { box, button, filters, col: button.dataset.colFilter };
    button.setAttribute('aria-expanded', 'true');
    drawFilter();
    box.addEventListener('change', e => {
      const input = e.target.closest('input[data-filter-list]');
      if (!input) return;
      filters.toggle(input.dataset.filterList, input.value, input.checked);
      applyFilters(filters);
      drawFilter(input);
    });
    box.addEventListener('click', e => {
      if (!e.target.closest('[data-filter-clear]')) return;
      filters.clear(_filterBox.col);
      applyFilters(filters);
      closeFilter(true);
    });
    (box.querySelector('input:checked') || box.querySelector('input'))?.focus({ preventScroll: true });
  }
  // What the column has, counted among the rows that the other filters leave.
  function drawFilter(focused = null) {
    const { box, filters, col } = _filterBox;
    const rows = filters.rows(), at = box.scrollTop;
    const parts = filters.lists(col).map(list => {
      const ticked = filters.chosen.get(list.id) || new Set();
      const counts = new Map([...ticked].map(v => [v, 0]));
      rows.forEach(r => filters.valuesOf(list.id, r).forEach(v => counts.set(v, (counts.get(v) || 0) + (filters.test(r, list.id) ? 1 : 0))));
      const place = v => (v === '' ? 1e6 : list.order ? (list.order.indexOf(v) + 1 || 1e5) : 0);
      const found = [...counts.keys()].sort((a, b) => place(a) - place(b) || a.localeCompare(b, undefined, { numeric: true }));
      if (found.length < 2 && !ticked.size) return '';
      return `<fieldset><legend>${x(list.label)}</legend>${found.map(v => `<label${counts.get(v) ? '' : ' class="is-empty"'}><input type="checkbox" data-filter-list="${x(list.id)}" value="${x(v)}" ${ticked.has(v) ? 'checked' : ''}>
        <span>${x(v || list.blank || 'None')}</span><small>${NUMBER.format(counts.get(v))}</small></label>`).join('')}</fieldset>`;
    }).join('');
    box.innerHTML = `${parts || '<p class="col-filter-none">All the same here: nothing to filter by.</p>'}
      ${filters.on(col) ? '<button type="button" class="exam-link-btn" data-filter-clear>Clear</button>' : ''}`;
    if (focused) [...box.querySelectorAll('input')].find(i => i.dataset.filterList === focused.dataset.filterList && i.value === focused.value)?.focus({ preventScroll: true });
    placeFilter();
    box.scrollTop = at;
  }
  // Under its funnel, wherever that is now (fewer rows can move it), and within the window.
  function placeFilter() {
    if (!_filterBox) return;
    const { box, button } = _filterBox;
    if (!button.isConnected || !button.getClientRects().length) return closeFilter();
    const r = button.getBoundingClientRect(), width = box.offsetWidth, height = box.offsetHeight;
    box.style.left = `${Math.max(8, Math.min(r.left - 10, innerWidth - width - 8))}px`;
    box.style.top = `${Math.max(8, r.bottom + 6 + height > innerHeight - 8 && r.top - 6 - height > 8 ? r.top - 6 - height : Math.min(r.bottom + 6, innerHeight - height - 8))}px`;
  }
  function closeFilter(refocus = false) {
    if (!_filterBox) return;
    const { box, button } = _filterBox;
    _filterBox = null;
    box.remove();
    button.setAttribute('aria-expanded', 'false');
    if (refocus && button.isConnected) button.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', e => {
    if (_filterBox && !_filterBox.box.contains(e.target) && !_filterBox.button.contains(e.target)) closeFilter();
  }, true);
  document.addEventListener('focusin', e => {
    if (_filterBox && !_filterBox.box.contains(e.target) && !_filterBox.button.contains(e.target)) closeFilter();
  });
  // Escape closes the list only, not the dialog under it; the arrows go through it.
  document.addEventListener('keydown', e => {
    if (!_filterBox) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return closeFilter(true); }
    if (!/^Arrow(Up|Down)$/.test(e.key) || !_filterBox.box.contains(e.target)) return;
    e.preventDefault();
    const stops = [..._filterBox.box.querySelectorAll('input, button')];
    stops[(stops.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]?.focus();
  }, true);
  window.addEventListener('resize', placeFilter, { passive: true });
  document.addEventListener('scroll', e => { if (_filterBox && !_filterBox.box.contains(e.target)) placeFilter(); }, { passive: true, capture: true });
  document.addEventListener('click', e => {
    const funnel = e.target.closest('.th-filter');
    if (funnel) {
      const again = _filterBox?.button === funnel;
      closeFilter(again);
      if (!again) openFilter(funnel);
      return;
    }
    const clear = e.target.closest('[data-clear-filters]');
    if (clear) {
      const filters = filtersOf(clear);
      filters?.clear();
      if (filters) applyFilters(filters);
      return;
    }
    const sort = e.target.closest('[data-own-sort]');
    if (sort) sortOwn(sort);
  });

  // ── Tables with all their rows on the page ──
  // Their heads sort and filter the rows as they are: by the cells' text, or a cell's data-v (a
  // number, a time; empty: last) and data-f (what it is filtered by, "|" between several). A head
  // sorts, again the other way, a third time back to the order given. Columns: a label, or
  // { label, filter: true, blank }; { label: '', hidden } for a column of buttons.
  function ownHeadsHtml(columns, count = 2) {
    return `<thead data-own-heads><tr>${columns.map((c, i) => {
      const { label, filter = false, blank = '', hidden = '' } = typeof c === 'string' ? { label: c } : c;
      return `<th data-label="${x(label)}" data-blank="${x(blank)}">${hidden ? `<span class="sr-only">${x(hidden)}</span>`
        : count > 1 ? sortHeadHtml('data-own-sort', String(i), x(label), null) + (filter ? filterHeadHtml('', String(i), label) : '') : x(label)}</th>`;
    }).join('')}</tr></thead>`;
  }
  // A table's sort and filters, from the first time a head is used.
  function ownTable(table) {
    if (table._own) return table._own;
    const heads = [...table.tHead.rows[0].cells], rows = [...table.tBodies[0].rows];
    const filters = headFilters({
      lists: col => [{ id: col, label: heads[col].dataset.label, blank: heads[col].dataset.blank }],
      values: (id, tr) => { const c = tr.cells[id]; return c?.dataset.f != null ? c.dataset.f.split('|') : c?.textContent; },
      rows: () => rows, redraw: () => showOwn(table),
    });
    return (table._own = { rows, filters, sort: null });
  }
  function ownValue(cell) {
    const v = cell?.dataset.v ?? cell?.textContent.trim().toLowerCase();
    return v == null || v === '' ? null : cell.dataset.v != null && Number.isFinite(Number(v)) ? Number(v) : v;
  }
  function showOwn(table) {
    const { rows, filters, sort } = ownTable(table);
    const body = table.tBodies[0];
    const shown = sortRows(rows.filter(tr => filters.test(tr)), sort, sort ? { [sort.key]: tr => ownValue(tr.cells[sort.key]) } : {});
    const hidden = rows.filter(tr => !filters.test(tr));
    hidden.forEach(tr => { tr.hidden = true; });
    shown.forEach(tr => { tr.hidden = false; });
    body.querySelector('.table-none')?.remove();
    body.append(...hidden, ...shown); // the last row on screen is the table's last
    if (!shown.length) body.insertAdjacentHTML('beforeend', `<tr class="table-none"><td class="table-message" colspan="${table.tHead.rows[0].cells.length}">${noMatchHtml('', 'Nothing matches the filters.')}</td></tr>`);
  }
  function sortOwn(button) {
    const table = button.closest('table'), own = ownTable(table), key = button.dataset.ownSort;
    own.sort = own.sort?.key !== key ? { key, dir: 1 } : own.sort.dir > 0 ? { key, dir: -1 } : null;
    drawOwnHeads(table);
    table.querySelector(`[data-own-sort="${key}"]`)?.focus({ preventScroll: true });
    showOwn(table);
  }
  function drawOwnHeads(table) {
    const { sort } = ownTable(table);
    [...table.tHead.rows[0].cells].forEach((th, i) => {
      const btn = th.querySelector('[data-own-sort]');
      if (!btn) return;
      btn.outerHTML = sortHeadHtml('data-own-sort', String(i), x(th.dataset.label), sort);
      if (sort?.key === String(i)) th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  }
  // Drawn again after a change (a leave dismissed): each table sorted and filtered as it was.
  const ownTablesIn = box => [...box.querySelectorAll('thead[data-own-heads]')].map(head => head.closest('table'));
  const ownViews = box => ownTablesIn(box).map(t => t._own && { sort: t._own.sort, chosen: [...t._own.filters.chosen] });
  function restoreOwnViews(box, views) {
    const tables = ownTablesIn(box);
    if (tables.length !== views.length) return;
    tables.forEach((table, i) => {
      if (!views[i]) return;
      const own = ownTable(table);
      own.sort = views[i].sort;
      views[i].chosen.forEach(([id, set]) => own.filters.chosen.set(id, set));
      drawOwnHeads(table);
      applyFilters(own.filters);
    });
  }

  // A class-list note as its filter lists it: "R EX, Termination: 13 Jun 2026" is R EX and
  // Termination; a note typed here, itself.
  function noteValues(note) {
    const text = String(note || '').trim();
    const flags = text.match(/^((?:R|EX)(?:\s+(?:R|EX))*)(?:,\s*(.+))?$/);
    return (flags ? [flags[1], flags[2]] : [text]).filter(Boolean).map(n => (/^termination:/i.test(n) ? 'Termination' : n.replace(/\|/g, '/')));
  }

  // What each column of the Grades list is filtered by.
  const ROSTER_LISTS = {
    name: [{ id: 'programme', label: 'Programme', blank: 'No programme' }, { id: 'note', label: 'Note', blank: 'No note' }],
    submitted: [{ id: 'submitted', label: 'Submitted', order: ['On time', 'Late', 'Auto', 'From file', 'Taking it now', 'Started, not submitted', 'Handed back', 'Not submitted'] }],
    grade: [{ id: 'grade', label: 'Grade', order: ['Graded', 'Partly graded', 'Not graded', 'No grade'] }],
    integrity: [{ id: 'integrity', label: 'Integrity', blank: 'Nothing noted' }],
  };
  const ROSTER_VALUES = {
    programme: r => r.student?.programme,
    note: r => noteValues(r.student?.note),
    submitted: r => {
      const s = r.sub;
      if (s && s.source !== 'manual') return [s.late ? 'Late' : 'On time', s.auto_submitted && 'Auto', s.source === 'imported' && 'From file'].filter(Boolean);
      if (!s && r.attempt?.returned && (r.state === 'taking' || r.state === 'started')) return 'Handed back';
      return !s && r.state === 'taking' ? 'Taking it now' : !s && r.state === 'started' ? 'Started, not submitted' : 'Not submitted';
    },
    grade: r => (!r.sub ? 'No grade' : !Number.isFinite(parseFloat(r.sub.grades?.totalScore)) ? 'Not graded' : r.sub.status === 'graded' ? 'Graded' : 'Partly graded'),
    integrity: r => integrityKinds(examById(EX.examId), r),
  };
  FILTERED.roster = headFilters({
    lists: col => ROSTER_LISTS[col] || [],
    values: (id, r) => ROSTER_VALUES[id](r),
    rows: () => listedRows(examById(EX.examId)),
    redraw: () => renderRosterRows(examById(EX.examId)),
  });

  function renderSubmissions(body, exam) {
    const anonymous = signInOf(exam) === 'anonymous';
    const paper = paperExam(exam);
    const all = rosterOf(exam);
    // The counts, filters and exports: of the group chosen (all of them without one).
    const rows = groupRows(exam, all);
    const group = chosenGroupLabel(exam);
    const classIp = classNetwork(EX.submissions);
    const online = rows.map(r => r.sub).filter(s => s && s.source !== 'manual');
    const graded = rows.filter(r => r.state === 'graded').length;
    const counts = paper
      ? [`${group ? `${group}: ` : ''}${rows.length} ${anonymous ? 'exam codes' : 'students'}`, `${graded} graded`]
      : [`${group ? `${group}: ` : ''}${rows.length} ${anonymous ? 'exam codes' : 'students'}`, `${online.length} submitted`,
        `${rows.filter(r => ROSTER_STATES[r.state].filter === 'to-grade').length} to grade`, `${graded} graded`,
        `${rows.filter(r => !r.sub || r.sub.source === 'manual').length} without a submission`];
    const filters = rosterFilters(exam);
    if (!filters.some(f => f[0] === EX.subFilter)) EX.subFilter = 'all';
    // Grades go out as they are: partly graded submissions count the points given so far.
    const withGrade = rows.filter(r => Number.isFinite(parseFloat(r.sub?.grades?.totalScore))).length;
    const of = group ? `, ${group}` : '';
    // The papers first (blank, and the key); then the students' (as handed in, graded) and the
    // grades list; then the files they uploaded.
    const uploaded = exam.file_count > 0 && online.length > 0;
    const exports = [
      { label: 'Exam paper', icon: 'fa-regular fa-file-lines', attrs: 'data-sub-action="paper"', disabled: paper,
        title: 'Blank, with every group\'s alternatives of the pool\'s questions' },
      { label: 'Exam answer key', icon: 'fa-solid fa-key', attrs: 'data-sub-action="paper-key"', disabled: paper,
        title: 'The exam paper with the answers and notes' },
      { separator: true },
      { label: `Submitted exams${of}`, icon: 'fa-regular fa-file', attrs: 'data-sub-action="pdf-submitted"', disabled: !online.length || paper,
        title: 'Each student\'s paper as they handed it in, not graded' },
      { label: `Graded exams${of}`, icon: 'fa-regular fa-file-pdf', attrs: 'data-sub-action="pdf-reports"', disabled: !online.length || paper,
        title: 'Each student\'s paper with the points, comments, correct answers and notes' },
      { label: `Grades list${of}`, icon: 'fa-solid fa-table-list', attrs: 'data-sub-action="pdf-grades"', disabled: !withGrade,
        title: group ? `The grades list to sign, ${group} only` : 'The grades list to sign' },
      { separator: true },
      { label: `Submitted files${of}`, icon: 'fa-regular fa-file-zipper', attrs: 'data-sub-action="zip"', disabled: !uploaded,
        title: uploaded ? 'The files students uploaded, a folder each' : 'No files were uploaded' },
    ];
    const more = [
      { label: 'Refresh', icon: 'fa-solid fa-rotate', attrs: 'data-sub-action="refresh"', title: 'Refreshes by itself while the exam is open' },
      ...(exam.file_count && canManage() ? [{ separator: true }, { label: 'Delete uploaded files', icon: 'fa-solid fa-trash', danger: true, attrs: 'data-sub-action="delete-files"',
        title: `${exam.file_count} file${exam.file_count === 1 ? '' : 's'}, ${formatBytes(exam.file_bytes)}: download the ZIP first` }] : []),
    ];
    // Pool questions changed since students got them: said quietly here; Export, Graded exams
    // offers to print them as they are now.
    const fixed = canManage() && !EX.isArchive ? fixedPoolIds(exam).size : 0;
    const facts = [counts.join(', '), exam.results_published ? 'Grades released' : 'Grades not released',
      exam.file_count && `${exam.file_count} uploaded file${exam.file_count === 1 ? '' : 's'}, ${formatBytes(exam.file_bytes)}`,
      fixed && [`${countOf(fixed, 'question')} changed in the pool since`,
        'Papers keep the questions as students had them, and grading goes by those. Export, Graded exams can print them as they are now.']].filter(Boolean);
    body.innerHTML = `
      <div class="section-topbar" data-no-dirty>
        ${examNavHtml(exam, 'grades')}
        <div class="add-bar">
          <button type="button" class="btn-sm" data-sub-action="eis" ${withGrade ? '' : 'disabled'} title="${withGrade ? 'Names and grades in the class list\'s order, to copy into EIS' : 'No grades yet'}"><i class="fa-solid fa-table-list" style="margin-right:6px"></i>Grades for EIS</button>
        </div>
        ${rowMenuHtml(exports, { text: 'Export', icon: 'fa-solid fa-download', label: 'Export' })}
        ${rowMenuHtml(more, { label: 'More actions' })}
      </div>
      <div class="exam-sub-head">
        <div class="exam-sub-facts">${facts.map(f => (Array.isArray(f) ? `<span title="${x(f[1])}">${x(f[0])}</span>` : `<span>${x(f)}</span>`)).join('')}</div>
      </div>
      ${paper ? `<p class="form-hint exam-edit-warning"><i class="fa-solid fa-pen" aria-hidden="true"></i><span>On paper: type each grade (out of ${x(fmt(exam.base))}) and press Enter. Saved at once.</span></p>` : ''}
      ${staleKeyNote(exam)}
      <div class="roster-tools" data-no-dirty>
        <div class="roster-filters" role="group" aria-label="Show">${filters.map(([id, label, test]) => {
          const n = rows.filter(test).length;
          return `<button type="button" data-roster-filter="${id}" aria-pressed="${EX.subFilter === id}"${n || id === 'all' ? '' : ' disabled'}>${x(label)}<span>${n}</span></button>`;
        }).join('')}</div>
        <div class="roster-bulk" id="roster-bulk" role="group" aria-label="The selected" hidden>
          <button type="button" class="roster-bulk-clear" data-bulk="clear" title="Clear the selection (Esc)" aria-label="Clear the selection"><i class="fa-solid fa-xmark"></i></button>
          <span class="roster-bulk-count" id="roster-bulk-count" aria-live="polite"></span>
          <button type="button" class="btn-sm btn-secondary" data-bulk="grade"><i class="fa-solid fa-pen"></i>Give a grade</button>
          ${paper ? '' : '<button type="button" class="btn-sm btn-secondary" data-bulk="autograde" title="Questions with an answer key, not graded yet"><i class="fa-solid fa-wand-magic-sparkles"></i>Autograde</button>'}
          ${paper ? '' : '<button type="button" class="btn-sm btn-secondary" data-bulk="download" title="Their graded exams: one PDF, or a PDF each"><i class="fa-solid fa-file-arrow-down"></i>Download</button>'}
          ${canManage() && !paper ? '<button type="button" class="btn-sm btn-secondary" data-bulk="return"><i class="fa-solid fa-rotate-left"></i>Hand back</button>' : ''}
          <button type="button" class="btn-sm btn-secondary" data-bulk="clear-grades" title="Removes their points, comments and feedback"><i class="fa-solid fa-eraser"></i>Clear grading</button>
          ${canManage() ? '<button type="button" class="btn-sm btn-red" data-bulk="delete"><i class="fa-solid fa-trash"></i>Delete</button>' : ''}
        </div>
        ${groupFilterHtml(exam, 'roster-group')}
        <input type="search" class="classlist-search" id="roster-search" placeholder="Search" aria-label="Search" value="${x(EX.subQuery)}">
      </div>
      <div class="data-table-container roster-wrap" data-no-dirty>
        <table class="data-table roster-table${paper ? ' is-paper' : ''}">
          <thead id="roster-head">${rosterHeadHtml(exam)}</thead>
          <tbody id="roster-rows"></tbody>
        </table>
      </div>`;
    renderRosterRows(exam, all, classIp);
  }

  // Pool questions whose answer key was fixed after students got them (lecturers only, not in
  // an archived course): a note with the way to regrade.
  function staleKeyNote(exam) {
    const stale = canManage() && !EX.isArchive ? staleKeys(exam) : [];
    if (!stale.length) return '';
    const students = new Set(stale.flatMap(entry => entry.uses.map(use => use.sub.id))).size;
    return `<p class="exam-edit-warning key-note" data-no-dirty><i class="fa-solid fa-key" aria-hidden="true"></i>
      <span>${stale.length === 1 ? 'A question\'s answer key was' : `The answer keys of ${stale.length} questions were`} changed in the question pool after ${countOf(students, 'student')} got ${stale.length === 1 ? 'it' : 'them'}: ${students === 1 ? 'that paper is' : 'their papers are'} still graded with the old ${stale.length === 1 ? 'key' : 'keys'}.</span>
      <button type="button" class="btn-sm btn-secondary" data-sub-action="key-regrade"><i class="fa-solid fa-rotate" aria-hidden="true"></i> Regrade</button></p>`;
  }

  function rosterHeadHtml(exam) {
    const sort = EX.subSort, paper = paperExam(exam);
    return `<tr><th class="select-cell"><input type="checkbox" id="roster-check-all" aria-label="Select everyone shown"></th>
            <th class="roster-n">${sortHeadHtml('data-roster-sort', '', '#', null)}</th>
            <th${ariaSort(sort, 'name')}>${sortHeadHtml('data-roster-sort', 'name', signInOf(exam) === 'anonymous' ? 'Exam Code' : 'Student', sort)}${signInOf(exam) === 'anonymous' ? '' : filterHeadHtml('roster', 'name', 'programme or note')}<span class="th-count" id="roster-shown" aria-live="polite"></span></th>
            ${paper ? `<th${ariaSort(sort, 'grade')}>${sortHeadHtml('data-roster-sort', 'grade', `Grade <span class="exam-muted">/ ${x(fmt(exam.base))}</span>`, sort)}${filterHeadHtml('roster', 'grade', 'grade')}</th>`
              : `<th${ariaSort(sort, 'submitted')}>${sortHeadHtml('data-roster-sort', 'submitted', 'Submitted', sort)}${filterHeadHtml('roster', 'submitted', 'submitted')}</th>
                 <th${ariaSort(sort, 'grade')}>${sortHeadHtml('data-roster-sort', 'grade', 'Grade', sort)}${filterHeadHtml('roster', 'grade', 'grade')}</th>
                 <th${ariaSort(sort, 'integrity')}>${sortHeadHtml('data-roster-sort', 'integrity', 'Integrity', sort, 'Sort by the time away')}${filterHeadHtml('roster', 'integrity', 'integrity')}</th>`}
            <th><span class="sr-only">Actions</span></th></tr>`;
  }

  function renderRosterRows(exam, rows = rosterOf(exam), classIp = classNetwork(EX.submissions)) {
    const tbody = document.getElementById('roster-rows');
    if (!tbody) return;
    const shown = visibleRows(exam, rows);
    const columns = paperExam(exam) ? 5 : 7;
    tbody.innerHTML = shown.length ? shown.map(r => rosterRowHtml(exam, r, classIp)).join('')
      : `<tr><td colspan="${columns}" class="table-message">${rows.length ? FILTERED.roster.on() ? noMatchHtml('roster') : 'Nobody here.' : signInOf(exam) === 'anonymous'
        ? 'No exam codes yet: add them on the Students tab.' : 'No students yet: add the class list on the Students tab.'}</td></tr>`;
    const count = document.getElementById('roster-shown');
    if (count) count.textContent = shown.length < rows.length ? `${NUMBER.format(shown.length)} of ${NUMBER.format(rows.length)}` : '';
    updateRosterSelection(exam, rows);
    if (EX.focusRow) {
      const tr = tbody.querySelector(`tr[data-sub-id="${CSS.escape(EX.focusRow)}"]`);
      EX.focusRow = null;
      if (tr) flashRow(tr);
    }
  }

  // A row brought into view and lit up for a moment: where the eye should land.
  function flashRow(tr) {
    requestAnimationFrame(() => {
      tr.scrollIntoView({ block: 'center' });
      tr.classList.remove('is-flash');
      void tr.offsetWidth;
      tr.classList.add('is-flash');
      setTimeout(() => tr.classList.remove('is-flash'), 1800);
    });
  }

  function rosterWhoHtml(exam, r) {
    const off = r.offList ? `<span class="badge exam-badge-note" title="Submitted, then removed from the ${r.code ? 'exam codes' : 'class list'}">Not on the list</span>` : '';
    // Their group, in its colour: in turns, the one they take this exam with (moved: another
    // than their own); otherwise their group in the course, if it has groups.
    const g = r.offList ? '' : r.sitting || (!sittingsOf(exam).length && !examOnly(exam) && (r.code ? codeGroupOf(r.code) : r.student?.group_name)) || '';
    const group = g ? `<span class="badge exam-badge-group${r.moved ? ' is-moved' : ''}" style="${groupStyle(g)}" title="${x(r.moved
      ? `Takes this exam with ${groupLabel(g)}; their own is ${r.student?.group_name ? groupLabel(r.student.group_name) : 'none'}` : r.code ? `Started with ${groupLabel(g)}` : groupLabel(g))}">${x(g)}${r.moved ? ' <i class="fa-solid fa-right-left" aria-hidden="true"></i>' : ''}</span>` : '';
    const pills = (...list) => (list.join('') ? `<span class="sub-pills">${list.join('')}</span>` : '');
    if (r.code) return `<span class="sub-who-line"><span class="sub-name exam-code-cell">${x(r.code)}</span>${pills(off, group)}</span>`;
    const s = r.student, no = shownNo(s.student_no);
    // The class list's note, as EIS gives it (R, R EX: repeating), to tell them apart here too.
    const note = s.note && !r.offList ? `<span class="badge exam-badge-flagnote" title="${x(`Note: ${s.note}`)}">${x(s.note)}</span>` : '';
    return `<span class="sub-who-line" title="${x([s.full_name, no, s.email].filter(Boolean).join(', '))}"><span class="sub-name">${x(s.full_name || s.email)}</span>${no ? `<span class="sub-id">${x(no)}</span>` : ''}${pills(off, note, group)}</span>`;
  }

  // The pills beside the time. Auto: the exam page submitted by itself when time ran out (the
  // student had not pressed Submit), with the answers they had given. Late: it reached
  // the server more than a minute after the end, kept on the device while it was offline. Each
  // can come without the other; both together, time ran out while the device was offline.
  const AUTO_TITLE = 'Submitted by the exam page when time ran out, with the answers given by then';
  function lateTitle(exam, s) {
    const after = exam.ends_at && s.submitted_at ? (Date.parse(s.submitted_at) - Date.parse(exam.ends_at)) / 1000 : NaN;
    return `Reached the server ${after > 0 ? `${formatSeconds(after)} after the end` : 'after the end'}: the device was offline and sent it once it was back`;
  }

  // Where the student stands: when it was submitted (with Late, Auto or From file), or not
  // submitted (taking it now, started, handed back), or a grade entered without a submission.
  function rosterStatusHtml(exam, r) {
    const s = r.sub;
    if (s && s.source === 'manual') return '<span class="roster-state is-none" title="The grade was entered by hand">No submission</span>';
    if (s) {
      const tags = [s.late && `<span class="badge exam-badge-late" title="${x(lateTitle(exam, s))}">Late</span>`,
        s.auto_submitted && `<span class="badge exam-badge-auto" title="${x(AUTO_TITLE)}">Auto</span>`,
        s.source === 'imported' && '<span class="badge exam-badge-note" title="Added from the student\'s backup file">From file</span>'].filter(Boolean).join('');
      return `<span class="roster-state is-${r.state}" title="Submitted ${x(formatWhen(s.submitted_at))}">${x(formatShortWhen(s.submitted_at))}</span>${tags}`;
    }
    // Allowed to carry on on another computer, until when (exam_allow_move).
    const until = r.attempt?.move_allowed_until && Date.parse(r.attempt.move_allowed_until) > Date.now() ? r.attempt.move_allowed_until : null;
    const move = until ? `<span class="badge exam-badge-note" title="${x(`Can carry on on another computer until ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`)}">Can move</span>` : '';
    if (r.state === 'taking') return `<span class="roster-state is-taking">${r.attempt.returned ? 'Handed back, taking it' : 'Taking it now'}</span>${move}`;
    if (r.state === 'started') {
      return `<span class="roster-state is-started" title="Last seen ${x(formatWhen(r.attempt.last_seen))}">${r.attempt.returned ? 'Handed back' : 'Started, not submitted'}</span>${move}`;
    }
    return '<span class="roster-state is-none">Not submitted</span>';
  }

  function rosterRowHtml(exam, r, classIp) {
    const s = r.sub;
    const paper = paperExam(exam);
    const ended = !examTakingAnswers(exam);
    const menu = s ? [
      ...(s.source !== 'manual' ? [
        { label: 'Recorded answers', icon: 'fa-regular fa-rectangle-list', attrs: 'data-sub-action="answers"', title: 'Exactly as they were received' },
        ...(canManage() ? [{ label: 'Hand back to the student', icon: 'fa-solid fa-rotate-left', attrs: 'data-sub-action="return"',
          title: 'With their answers, while the exam is open' },
        { label: 'Hand back a new paper', icon: 'fa-solid fa-file-circle-plus', attrs: 'data-sub-action="new-paper"',
          title: 'They start again, with new questions' }] : []),
      ] : []),
      ...(canManage() ? [{ label: s.source === 'manual' ? 'Remove the grade' : 'Delete submission', icon: 'fa-solid fa-trash', danger: true, attrs: 'data-sub-action="delete"' }] : []),
    ] : [
      // Started, not submitted: their computer broke down (exam_allow_move).
      ...(canManage() && !paper && r.attempt && !ended ? [{ label: 'Allow another computer', icon: 'fa-solid fa-laptop', attrs: 'data-sub-action="allow-move"',
        title: 'For 30 minutes, another computer can carry on with their answers' }] : []),
      ...(canManage() && !paper ? [{ label: 'Add from a backup file', icon: 'fa-solid fa-file-import', attrs: 'data-sub-action="import"',
        title: 'The file the exam page saved for them' }] : []),
    ];
    // In turns: take it with another group, for this exam only (missed their own), or back.
    if (canManage() && r.student?.id && !r.offList && sittingsOf(exam).length > 1 && (!s || s.source === 'manual')) {
      const others = sittingsOf(exam).filter(t => t.group !== r.sitting);
      menu.push({ separator: true }, ...others.map(t => ({ label: `Take it with ${groupLabel(t.group)}`, icon: 'fa-solid fa-right-left',
        attrs: `data-sub-action="move-group" data-group="${x(t.group)}"`, title: `This exam only, ${formatShortWhen(t.starts_at)}: they can't take it with their own group then` })));
      if (r.moved) menu.push({ label: `Back to their own group${r.student.group_name ? ` (${groupLabel(r.student.group_name)})` : ''}`, icon: 'fa-solid fa-rotate-left', attrs: 'data-sub-action="move-group" data-group=""' });
    }
    // One action a row, the same size in every row: Grade (work to do, filled), Review (graded),
    // Enter grade (no submission), Feedback (an exam on paper).
    const act = (kind, action, icon, label, attrs = '') => `<button type="button" class="row-act is-${kind}" data-sub-action="${action}" ${attrs}><i class="${icon}" aria-hidden="true"></i><span>${label}</span></button>`;
    const actions = paper
      ? act('done', 'grade', 'fa-regular fa-comment', 'Feedback', s ? '' : 'disabled title="Type a grade first"')
      : s ? (s.status === 'graded' ? act('done', 'grade', 'fa-solid fa-check', 'Review', 'title="Graded: see or change the grading"')
        : act('todo', 'grade', 'fa-solid fa-pen', 'Grade'))
      : act('add', 'enter-grade', 'fa-solid fa-plus', 'Enter grade', ended ? 'title="A grade without a submission"' : 'disabled title="Once the exam has closed"');
    const grade = parseFloat(s?.grades?.totalScore);
    const name = r.code || r.student?.full_name || r.student?.email || '';
    return `<tr data-row-key="${x(r.key)}"${s ? ` data-sub-id="${x(s.id)}"` : ''} class="roster-row is-${r.state}">
      <td class="select-cell"><input type="checkbox" class="row-check" aria-label="Select ${x(name)}"></td>
      <td class="roster-n">${r.n}</td>
      <td class="sub-who">${rosterWhoHtml(exam, r)}</td>
      ${paper ? `<td class="roster-grade"><label class="inline-grade"><span class="sr-only">Grade</span><input type="number" min="0" max="${x(String(parseFloat(exam.base) || 100))}" step="any"
          value="${Number.isFinite(grade) ? x(String(Math.round(grade / (parseFloat(s.grades.maxScore) || exam.base) * exam.base * 100) / 100)) : ''}" data-inline-grade
          ${canManage() || EX.access === 'grade' ? '' : 'disabled'}></label></td>`
        : `<td class="sub-status">${rosterStatusHtml(exam, r)}</td>
      <td class="sub-grade">${s ? gradeCellHtml(s, exam) : '<span class="exam-muted">—</span>'}</td>
      <td class="sub-checks">${s && s.source !== 'manual' ? `<span class="sub-flags">${recordFlagsHtml(recordOf(exam, r))}${networkCellHtml(s, classIp)}${deliveryFlagHtml(s)}</span>`
        : !s && r.attempt?.integrity ? `<span class="sub-flags">${recordFlagsHtml(recordOf(exam, r))}</span>` : ''}</td>`}
      <td class="sub-actions">${actions}${menu.length ? rowMenuHtml(menu, { label: 'More actions' }) : ''}</td></tr>`;
  }

  // A submission sent after the end from the device it was taken on (offline meanwhile).
  function deliveryFlagHtml(s) {
    const d = s.delivery;
    const screen = s.fingerprint?.extendedScreen ? subFlagHtml('Second screen', 'warn', '', 'A second screen was connected') : '';
    if (d?.by === 'server') return screen + subFlagHtml('Not on the page', 'plain', 'delivery', 'Submitted at the end from the answers last saved: the exam page was not open then');
    if (!d?.last_online) return screen;
    const changed = d.changed?.length || 0;
    return screen + subFlagHtml(changed ? `${changed} changed offline` : 'Kept offline', changed ? 'warn' : 'plain', 'delivery',
      'Kept on the device while it was offline: when it went offline, and which answers changed');
  }

  function deliveryHtml(exam, s) {
    const d = s.delivery || {};
    if (d.by === 'server') {
      return `<p>Started but not submitted, and the exam page was closed when it ended. It was submitted for them with the answers last saved (the page saves them as they go).</p>
        <dl>
          <dt>Last saved</dt><dd>${d.draft_at ? x(formatWhen(d.draft_at)) : 'Never: no answers were saved'}</dd>
          <dt>Last on the page</dt><dd>${d.last_online ? x(formatWhen(d.last_online)) : 'Not known'}</dd>
        </dl>
        <p class="form-hint">If the device kept newer answers offline, they replace these once it is back, unless graded.</p>`;
    }
    const numbers = new Map();
    let n = 0;
    subQuestions(exam, s).forEach((q, i) => { if (q.type !== 'text_only') numbers.set(i + 1, ++n); });
    const changed = (d.changed || []).map(p => numbers.get(p) ? `Question ${numbers.get(p)}` : null).filter(Boolean);
    return `<p>These answers were kept on the student's device while it had no connection, and sent after the exam ended.</p>
      <dl>
        <dt>Last online</dt><dd>${d.last_online ? x(formatWhen(d.last_online)) : 'Not known'}</dd>
        <dt>Last saved here</dt><dd>${d.draft_at ? x(formatWhen(d.draft_at)) : 'Never: the answers were not saved here before'}</dd>
        <dt>Collected on the device</dt><dd>${d.collected_at ? `${x(formatWhen(d.collected_at))} <span class="exam-muted">(the device's own clock)</span>` : 'Not known'}</dd>
        <dt>Sent</dt><dd>${x(formatWhen(s.submitted_at))}</dd>
        <dt>Different from the last save</dt><dd>${changed.length ? x(changed.join(', ')) : 'Nothing'}</dd>
      </dl>
      <p class="form-hint">Answers changed while offline: compare their time with the exam's end.</p>`;
  }

  // The grade on the exam's base, and the points; or how far grading got.
  function gradeCellHtml(s, exam) {
    const g = s.grades;
    if (!g || !Number.isFinite(parseFloat(g.totalScore))) return '<span class="exam-muted">Not graded</span>';
    const [grade, base] = gradeOnBase(g, exam.base).split(' / ');
    if (paperExam(exam) || s.source === 'manual' && !Object.keys(g.questionGrades || {}).length) {
      return `<span class="sub-score"><strong>${x(grade)}</strong> / ${x(base)}</span>`;
    }
    const points = `${fmt(g.totalScore)} of ${fmt(g.maxScore)} points`;
    if (s.status !== 'graded') return `<span class="sub-partial" title="${x(points)} so far">Partly graded <span class="exam-muted">${x(fmt(g.totalScore))}/${x(fmt(g.maxScore))}</span></span>`;
    return `<span class="sub-score" title="${x(points)}"><strong>${x(grade)}</strong> / ${x(base)}</span>`;
  }

  // In the grading page's order (the class list's, or EIS's for exam codes), within its filter
  // and search: Previous and Next in grading follow it. all: every submission, for exports.
  function sortedSubmissions(exam, all = false) {
    return (all ? groupRows(exam) : visibleRows(exam)).map(r => r.sub).filter(Boolean);
  }

  function onRosterInput(e) {
    if (S.section !== 'exams' || EX.view !== 'submissions' || !e.target.matches('#roster-search')) return;
    EX.subQuery = e.target.value.trim().toLowerCase();
    renderRosterRows(examById(EX.examId));
  }

  function onRosterChange(e) {
    if (S.section === 'exams' && EX.view === 'submissions' && e.target.id === 'roster-group') {
      setGroupFilter(e.target.value);
      const y = window.scrollY;
      renderSubmissions(document.getElementById('section-body'), examById(EX.examId));
      window.scrollTo({ top: y });
      return;
    }
    if (S.section !== 'exams' || EX.view !== 'submissions' || !e.target.matches('[data-inline-grade]')) return;
    saveInlineGrade(examById(EX.examId), e.target);
  }

  // Enter in a grade field saves it and goes to the next row's.
  function onRosterKeydown(e) {
    if (e.key !== 'Enter' || !e.target.matches?.('[data-inline-grade]')) return;
    e.preventDefault();
    const fields = [...document.querySelectorAll('#roster-rows [data-inline-grade]:not(:disabled)')];
    const next = fields[fields.indexOf(e.target) + 1];
    e.target.blur();
    next?.focus();
    next?.select();
  }

  // A paper exam's grade, typed in its row: a grade-only entry is made the first time, and the
  // grade saved on it (cleared: not graded).
  async function saveInlineGrade(exam, input) {
    const tr = input.closest('tr');
    const row = rosterOf(exam).find(r => r.key === tr.dataset.rowKey);
    if (!row) return;
    const base = parseFloat(exam.base) || 100;
    const raw = input.value.trim();
    const value = raw === '' ? null : parseFloat(raw.replace(',', '.'));
    if (raw !== '' && (!Number.isFinite(value) || value < 0 || value > base)) {
      input.classList.add('field-error');
      toast(`A grade is a number from 0 to ${fmt(base)}`, 'err');
      return;
    }
    input.classList.remove('field-error');
    if (value == null && !row.sub) return;
    tr.classList.add('is-saving');
    try {
      let id = row.sub?.id;
      if (!id) id = await rpc('exam_add_submission', { p_exam_id: exam.id, p_student: row.student?.id || null, p_code: row.code || null, p_submission: null });
      const grades = manualGrades(row, value, base);
      const status = value == null ? 'submitted' : 'graded';
      await rpc('exam_save_grades', { p_submission_id: id, p_grades: grades, p_status: status });
      const sub = row.sub || { id, source: 'manual', exam_code: row.code || null, student_no: row.code ? '' : row.key,
        student_name: row.student?.full_name || '', student_email: row.student?.email || '', answers: {}, activity: {}, network: [], files: [] };
      Object.assign(sub, { grades, status });
      if (!row.sub) EX.submissions.push(sub);
      tr.classList.remove('is-saving');
      tr.classList.add('is-saved');
      tr.dataset.subId = id;
      tr.querySelector('[data-sub-action="grade"]')?.removeAttribute('disabled');
      setTimeout(() => tr.classList.remove('is-saved'), 1200);
      updateRosterCounts(exam);
    } catch (error) {
      tr.classList.remove('is-saving');
      input.classList.add('field-error');
      toast(`Not saved: ${error.message}`, 'err');
    }
  }

  // The filter counts, after a grade typed in a row (the rows stay as they are, for typing on).
  function updateRosterCounts(exam) {
    const rows = groupRows(exam);
    document.querySelectorAll('[data-roster-filter]').forEach(btn => {
      const filter = rosterFilters(exam).find(f => f[0] === btn.dataset.rosterFilter);
      const n = rows.filter(filter[2]).length;
      btn.querySelector('span').textContent = n;
      btn.disabled = !n && filter[0] !== 'all';
    });
  }

  // ── Selecting rows on the grades list ──
  // The checkbox selects a row (Shift: the range from the last one); the header's selects
  // everyone shown. The filters give way to what can be done with them: a grade for those
  // without a submission, hand back, delete. A search or a group keeps what was ticked before
  // (search, tick, search again, tick more): the count says how many aren't shown, and the
  // actions take them all.
  const rosterRowsShown = exam => visibleRows(exam);

  function updateRosterSelection(exam, rows = rosterOf(exam)) {
    const tbody = document.getElementById('roster-rows');
    if (!tbody) return;
    const shown = new Set(visibleRows(exam, rows).map(r => r.key));
    const listed = new Set(rows.map(r => r.key));
    [..._rosterSel].forEach(k => { if (!listed.has(k)) _rosterSel.delete(k); }); // gone from the list
    tbody.querySelectorAll('tr[data-row-key]').forEach(tr => {
      const on = _rosterSel.has(tr.dataset.rowKey);
      tr.classList.toggle('is-selected', on);
      const box = tr.querySelector('.row-check');
      if (box) box.checked = on;
    });
    const all = document.getElementById('roster-check-all');
    if (all) {
      all.checked = shown.size > 0 && [...shown].every(k => _rosterSel.has(k));
      all.indeterminate = !all.checked && [...shown].some(k => _rosterSel.has(k));
      all.disabled = !shown.size;
    }
    const chosen = rows.filter(r => _rosterSel.has(r.key));
    const bulk = document.getElementById('roster-bulk');
    const filters = document.querySelector('.roster-filters');
    if (!bulk) return;
    bulk.hidden = !chosen.length;
    if (filters) filters.hidden = !!chosen.length;
    if (!chosen.length) return;
    const hidden = chosen.filter(r => !shown.has(r.key)).length;
    document.getElementById('roster-bulk-count').textContent = `${chosen.length} selected${hidden ? ` (${hidden} not shown)` : ''}`;
    const { grade, auto, download, back, clear, remove } = bulkTargets(exam, chosen);
    const set = (name, list, why) => {
      const b = bulk.querySelector(`[data-bulk="${name}"]`);
      if (!b) return;
      b.disabled = !list.length;
      b.title = list.length ? (list.length < chosen.length ? `${list.length} of the ${chosen.length} selected` : '') : why;
    };
    set('grade', grade, paperExam(exam) ? '' : examTakingAnswers(exam) ? 'Once the exam has closed' : 'Everyone selected has a submission: grade those on their own page');
    set('autograde', auto, examCanAutograde(exam) ? 'Nobody selected has answers' : 'No question has an answer key');
    set('download', download, 'Nobody selected has answers');
    set('return', back, 'Nobody selected has answers to hand back');
    set('clear-grades', clear, 'Nobody selected is graded');
    set('delete', remove, 'Nobody selected has a submission or a grade');
  }

  // While the exam takes answers (until 10 minutes after its end), nobody gets a grade without a submission.
  const examTakingAnswers = exam => !!(exam.questions?.length && exam.starts_at && Date.now() >= Date.parse(exam.starts_at)
    && (!exam.ends_at || Date.now() <= Date.parse(exam.ends_at) + 10 * 60000));

  // Whether any question of the exam (or that its students drew from the pool) has an answer key.
  const examCanAutograde = exam => (exam.questions || []).some(canAutograde)
    || (hasPool(exam.questions) && EX.submissions.some(s => subQuestions(exam, s).some(canAutograde)));

  // Who each action applies to, of the chosen rows. A grade given here goes to those without
  // answers (absent, or a grade entered by hand before); answers are graded on their own page.
  function bulkTargets(exam, chosen) {
    const paper = paperExam(exam);
    const answered = chosen.filter(r => r.sub && r.sub.source !== 'manual');
    return {
      grade: paper ? chosen : examTakingAnswers(exam) ? [] : chosen.filter(r => (!r.sub || r.sub.source === 'manual') && r.state !== 'taking'),
      auto: examCanAutograde(exam) ? answered.filter(r => subQuestions(exam, r.sub).some(canAutograde)) : [],
      download: answered,
      back: canManage() ? answered : [],
      clear: chosen.filter(r => r.sub?.grades),
      remove: canManage() ? chosen.filter(r => r.sub) : [],
    };
  }

  function onRosterCheck(exam, box, e) {
    const tr = box.closest('tr[data-row-key]');
    // Select all: those shown join (or leave) the selection; the others ticked stay.
    if (box.id === 'roster-check-all') {
      rosterRowsShown(exam).forEach(r => (box.checked ? _rosterSel.add(r.key) : _rosterSel.delete(r.key)));
      return updateRosterSelection(exam);
    }
    if (!tr) return;
    const key = tr.dataset.rowKey;
    if (e.shiftKey && _rosterAnchor && _rosterAnchor !== key) {
      const keys = rosterRowsShown(exam).map(r => r.key);
      const [a, b] = [keys.indexOf(_rosterAnchor), keys.indexOf(key)].sort((p, q) => p - q);
      if (a >= 0) keys.slice(a, b + 1).forEach(k => (box.checked ? _rosterSel.add(k) : _rosterSel.delete(k)));
    } else if (box.checked) _rosterSel.add(key);
    else _rosterSel.delete(key);
    _rosterAnchor = key;
    updateRosterSelection(exam);
  }

  // Escape clears the selection; Ctrl/Cmd+A, once something is selected, takes everyone shown.
  document.addEventListener('keydown', e => {
    if (S.section !== 'exams' || EX.view !== 'submissions' || !_rosterSel.size || !document.getElementById('roster-rows')) return;
    if (e.target.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('.modal-overlay.open')) return;
    const exam = examById(EX.examId);
    if (!exam) return;
    if (e.key === 'Escape') { _rosterSel.clear(); updateRosterSelection(exam); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      rosterRowsShown(exam).forEach(r => _rosterSel.add(r.key));
      updateRosterSelection(exam);
    }
  });

  async function onBulkAction(exam, action) {
    const chosen = rosterOf(exam).filter(r => _rosterSel.has(r.key));
    if (action === 'clear') { _rosterSel.clear(); return updateRosterSelection(exam); }
    const targets = bulkTargets(exam, chosen);
    if (action === 'grade') return bulkGrade(exam, targets.grade, chosen.length);
    if (action === 'return') return bulkReturn(exam, targets.back, chosen.length);
    if (action === 'autograde') return bulkAutograde(exam, targets.auto);
    if (action === 'download') return openGradedExport(exam, targets.download.map(r => r.sub), { selected: true });
    if (action === 'clear-grades') return bulkClear(exam, targets.clear, chosen.length);
    if (action === 'delete') return bulkDelete(exam, targets.remove, chosen.length);
  }

  const rowName = r => r.code ? `exam code ${r.code}` : (r.student?.full_name || r.student?.email || r.key);
  const countOf = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const skippedNote = (n, total, one, many) => (n < total ? `\n\n${total - n} of the selected ${total - n === 1 ? one : many}.` : '');

  // The grade-only entry a grade without a submission is kept on: the grade on the exam's base.
  function manualGrades(row, value, base) {
    return { ...(row.sub?.grades || {}), totalScore: value == null ? '' : String(value), maxScore: base,
      percentage: value == null ? '' : `${(value / base * 100).toFixed(1)}%`, gradedAt: new Date().toISOString(), gradedBy: S.access?.email || '', questionGrades: {} };
  }

  // Runs one call per row, in turn; how many went through, and the first error.
  async function eachRow(rows, call) {
    let done = 0, failed = null;
    for (const r of rows) {
      try { await call(r); done++; } catch (error) { failed ||= `${rowName(r)}: ${error.message}`; }
    }
    return { done, failed };
  }

  function bulkReport({ done, failed }, what) {
    if (failed) toast(`${done ? `${what(done)}; ` : ''}not all went through. ${failed}`, 'err');
    else toast(what(done), 'ok');
  }

  // The same grade for everyone chosen without a submission (0 for those absent, by default).
  async function bulkGrade(exam, rows, chosen) {
    if (!rows.length) return;
    const base = parseFloat(exam.base) || 100;
    const ov = overlay('exam-bulk-grade', { wide: false });
    ov.title('Give a Grade');
    const regrade = rows.filter(r => r.sub).length;
    ov.body.innerHTML = `
      <p>The grade for ${rows.length === 1 ? x(rowName(rows[0])) : `the <strong>${rows.length}</strong> selected`}${paperExam(exam) ? '' : ` without a submission`}, out of ${x(fmt(base))}.
        ${regrade ? (regrade === rows.length ? (regrade === 1 ? 'The grade it has is replaced.' : 'The grades they have are replaced.')
          : `${regrade} of them already ${regrade === 1 ? 'has a grade, which is' : 'have grades, which are'} replaced.`) : ''}</p>
      ${!paperExam(exam) && rows.length < chosen ? `<p class="form-hint">${chosen - rows.length} of the selected ${chosen - rows.length === 1 ? 'has' : 'have'} a submission: grade it on its page.</p>` : ''}
      <label class="bulk-grade-field">Grade <input type="number" id="bulk-grade-value" min="0" max="${base}" step="any" value="0"> <span>/ ${x(fmt(base))}</span></label>`;
    ov.foot.innerHTML = `<button type="button" class="btn-sm btn-secondary" data-close>Cancel</button>
      <button type="button" class="btn-sm btn-green" id="bulk-grade-save"><i class="fa-solid fa-check"></i> Give ${rows.length === 1 ? 'grade' : `${rows.length} grades`}</button>`;
    ov.open();
    const input = document.getElementById('bulk-grade-value');
    setTimeout(() => { input.focus(); input.select(); }, 60);
    input.onkeydown = e => { if (e.key === 'Enter') document.getElementById('bulk-grade-save').click(); };
    document.getElementById('bulk-grade-save').onclick = async () => {
      const value = parseFloat(String(input.value).replace(',', '.'));
      if (!Number.isFinite(value) || value < 0 || value > base) {
        input.classList.add('field-error');
        return toast(`A grade is a number from 0 to ${fmt(base)}`, 'err');
      }
      const button = document.getElementById('bulk-grade-save');
      button.disabled = true;
      const result = await eachRow(rows, async r => {
        const id = r.sub?.id || await rpc('exam_add_submission', { p_exam_id: exam.id, p_student: r.student?.id || null, p_code: r.code || null, p_submission: null });
        await rpc('exam_save_grades', { p_submission_id: id, p_grades: manualGrades(r, value, base), p_status: 'graded' });
      });
      ov.close();
      _rosterSel.clear();
      bulkReport(result, n => `Gave ${fmt(value)} to ${countOf(n, 'student')}`);
      await refreshAfterChange(exam.id);
    };
  }

  // Autograde for the chosen: questions with an answer key and no points yet; points given stay.
  async function bulkAutograde(exam, rows) {
    if (!rows.length) return;
    let questions = 0;
    const result = await eachRow(rows, async r => {
      const graded = autogradeSubmission(exam, r.sub);
      if (!graded) return;
      questions += graded.changed;
      await rpc('exam_save_grades', { p_submission_id: r.sub.id, p_grades: graded.grades, p_status: graded.status });
    });
    _rosterSel.clear();
    bulkReport(result, () => (questions ? `Autograded ${questions} question${questions === 1 ? '' : 's'} in ${countOf(rows.length, 'submission')}` : 'Nothing left to autograde'));
    await refreshAfterChange(exam.id);
  }

  async function bulkClear(exam, rows, chosen) {
    if (!rows.length) return;
    if (!(await confirmDialog(`Clear the grading of ${rows.length === 1 ? rowName(rows[0]) : `${rows.length} students`}? Every point, comment and the feedback is removed.`
      + skippedNote(rows.length, chosen, 'is not graded', 'are not graded'), { title: 'Clear Grading', okLabel: 'Clear', danger: true, okIcon: 'fa-eraser' }))) return;
    const result = await eachRow(rows, r => rpc('exam_save_grades', { p_submission_id: r.sub.id, p_grades: null, p_status: 'submitted' }));
    _rosterSel.clear();
    bulkReport(result, n => `Cleared ${countOf(n, 'grading', 'gradings')}`);
    await refreshAfterChange(exam.id);
  }

  async function bulkReturn(exam, rows, chosen) {
    if (!rows.length || !requirePermission(canManage())) return;
    const open = examStatus(exam).key === 'open';
    const graded = rows.filter(r => r.sub.grades).length;
    const message = `Hand back ${rows.length === 1 ? `${rowName(rows[0])}'s exam` : `the exams of ${rows.length} students`}? Their answers return to their exam page, and they can change them and submit again while the exam is open.`
      + (graded ? `\n\n${graded === rows.length ? 'Their grades are' : `${graded} grade${graded === 1 ? ' is' : 's are'}`} removed.` : '')
      + (open ? '' : '\n\nThe exam has ended: extend its duration in Settings so they can continue. Students who never started it can then take it too.')
      + skippedNote(rows.length, chosen, 'has no answers to hand back', 'have no answers to hand back');
    if (!(await confirmDialog(message, { title: 'Hand Back', okLabel: 'Hand back', okIcon: 'fa-rotate-left' }))) return;
    const result = await eachRow(rows, r => rpc('exam_return_submission', { p_id: r.sub.id }));
    _rosterSel.clear();
    bulkReport(result, n => `Handed back to ${countOf(n, 'student')}`);
    await refreshAfterChange(exam.id);
  }

  async function bulkDelete(exam, rows, chosen) {
    if (!rows.length || !requirePermission(canManage())) return;
    const manual = rows.filter(r => r.sub.source === 'manual').length, real = rows.length - manual;
    const parts = [real && `${countOf(real, 'submission')} (answers and grades)`, manual && `${countOf(manual, 'grade')} entered by hand`].filter(Boolean);
    const message = `Delete ${parts.join(' and ')}? This cannot be undone.` + skippedNote(rows.length, chosen, 'has nothing to delete', 'have nothing to delete');
    if (!(await confirmDialog(message, { title: 'Delete', okLabel: 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
    const result = await eachRow(rows, r => rpc('exam_delete_submission', { p_id: r.sub.id }));
    _rosterSel.clear();
    bulkReport(result, n => `Deleted ${countOf(n, 'entry', 'entries')}`);
    await refreshAfterChange(exam.id);
  }

  async function onSubmissionsAction(btn) {
    const exam = examById(EX.examId);
    if (!exam) return;
    if (btn.dataset.bulk) return onBulkAction(exam, btn.dataset.bulk);
    if ('rosterSort' in btn.dataset) {
      EX.subSort = nextSort(EX.subSort, btn.dataset.rosterSort);
      document.getElementById('roster-head').innerHTML = rosterHeadHtml(exam);
      return renderRosterRows(exam);
    }
    if (btn.dataset.rosterFilter) {
      EX.subFilter = btn.dataset.rosterFilter;
      document.querySelectorAll('[data-roster-filter]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      return renderRosterRows(exam);
    }
    const tr = btn.closest('[data-row-key]');
    const row = tr ? rosterOf(exam).find(r => r.key === tr.dataset.rowKey) : null;
    const sub = row?.sub || EX.submissions.find(s => s.id === tr?.dataset.subId);
    switch (btn.dataset.subAction) {
      case 'refresh': return refreshAfterChange(exam.id);
      case 'key-regrade': {
        const stale = staleKeys(exam);
        return stale.length ? openKeyRegrade(exam, stale, { fromPool: true }) : toast('Every paper already has the pool\'s answer keys', 'ok');
      }
      case 'answers': return showInfo('Answers', jsonListHtml(sub.answers));
      case 'network': return showNetwork(exam, sub);
      case 'activity': return showRecord(exam, row || { key: sub?.id, sub });
      case 'delivery': return showInfo(`Sent late: ${sub.student_name || sub.exam_code}`, deliveryHtml(exam, sub));
      case 'grade': return openGrading(exam, sub);
      case 'enter-grade': return enterGrade(exam, row);
      case 'import': return importBackupFile(exam, row);
      case 'allow-move': return allowMove(exam, row);
      case 'move-group': return moveToGroup(exam, row, btn.dataset.group || '');
      case 'return': return returnSubmission(exam, sub);
      case 'new-paper': return returnNewPaper(exam, sub);
      case 'delete': return deleteSubmission(exam, sub);
      case 'delete-files': return deleteFiles(exam);
      case 'paper': return openPaperDialog(exam);
      case 'paper-key': return openPaperDialog(exam, { key: true });
      case 'zip': return exportSubmittedFiles(exam);
      case 'pdf-grades': return exportGradesPdf(exam);
      case 'pdf-submitted': return openGradedExport(exam, sortedSubmissions(exam, true).filter(s => s.source !== 'manual'), { ungraded: true });
      case 'pdf-reports': return openGradedExport(exam, sortedSubmissions(exam, true).filter(s => s.source !== 'manual' || s.grades));
      case 'eis': return showEisGrades(exam);
    }
  }

  // A grade for someone without a submission (absent, or answered on paper): an entry with no
  // answers, graded question by question like the others.
  async function enterGrade(exam, row) {
    if (!row) return;
    const button = document.querySelector(`tr[data-row-key="${CSS.escape(row.key)}"] [data-sub-action="enter-grade"]`);
    if (button) { button.disabled = true; button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i><span>Opening</span>'; }
    try {
      const id = await rpc('exam_add_submission', { p_exam_id: exam.id, p_student: row.student?.id || null, p_code: row.code || null, p_submission: null });
      await refreshAfterChange(exam.id);
      const sub = EX.submissions.find(s => s.id === id);
      if (sub) openGrading(examById(exam.id) || exam, sub);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // The worst case: the answers never reached the server, but the student has the backup file
  // the exam page saved to their downloads. It becomes their submission (marked From file).
  function importBackupFile(exam, row) {
    if (!row || !requirePermission(canManage())) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      let data;
      try { data = JSON.parse(await file.text()); } catch { toast('This is not a backup file from the exam page', 'err'); return; }
      if (!data?.answers || typeof data.answers !== 'object' || !data.examDetails) { toast('This is not a backup file from the exam page', 'err'); return; }
      const problems = [];
      if (data.examDetails.ExamId && data.examDetails.ExamId !== exam.id) problems.push(`it is from another exam (${data.examDetails.Name || 'unknown'})`);
      const info = data.studentInfo || {};
      if (row.code && info.examCode && info.examCode !== row.code) problems.push(`it is for exam code ${info.examCode}`);
      if (row.student && (info.student_no || info.email) && info.student_no !== row.student.student_no && String(info.email || '').toLowerCase() !== row.student.email) {
        problems.push(`it is for ${info.name || info.email || info.student_no}`);
      }
      const who = row.code ? `exam code ${row.code}` : row.student.full_name;
      const answered = Object.keys(data.answers).filter(k => /^ans-\d+$/.test(k)).length;
      const message = `Add this file as the submission of ${who}? It has ${answered} answer${answered === 1 ? '' : 's'}${data.submissionTimestamp ? `, saved ${formatWhen(data.submissionTimestamp)}` : ''}.`
        + (problems.length ? `\n\nCareful: ${problems.join(', and ')}.` : '')
        + '\n\nThe student had this file, so they could have changed it: it is marked "From file".';
      if (!(await confirmDialog(message, { title: 'Add from a Backup File', okLabel: 'Add', okIcon: 'fa-file-import', danger: problems.length > 0 }))) return;
      try {
        await rpc('exam_add_submission', { p_exam_id: exam.id, p_student: row.student?.id || null, p_code: row.code || null, p_submission: {
          answers: data.answers, question_ids: Array.isArray(data.questionIds) ? data.questionIds : null, activity: data.activity || {},
          fingerprint: data.fingerprint || {}, file_time: data.submissionTimestamp || null } });
        toast(`Added for ${who}`, 'ok');
        await refreshAfterChange(exam.id);
      } catch (error) {
        toast(error.message, 'err');
      }
    };
    input.click();
  }

  // Hands a submission back: the student can carry on from their answers while the exam is open.
  async function returnSubmission(exam, sub) {
    if (!sub || !requirePermission(canManage())) return;
    const who = sub.student_name || `exam code ${sub.exam_code}`;
    const open = examStatus(exam).key === 'open';
    const until = exam.ends_at ? new Date(exam.ends_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    const message = `Hand ${who}'s exam back? Their answers return to their exam page, and they can change them and submit again while the exam is open${open && until ? ` (until ${until})` : ''}.`
      + (sub.grades ? '\n\nIts grade is removed.' : '')
      + (open ? '' : '\n\nThe exam has ended: extend its duration in Settings so they can continue. Students who never started it can then take it too.');
    if (!(await confirmDialog(message, { title: 'Hand Back', okLabel: 'Hand back', okIcon: 'fa-rotate-left' }))) return;
    try {
      await rpc('exam_return_submission', { p_id: sub.id });
      toast(`Handed back to ${who}`, 'ok');
      await refreshAfterChange(exam.id);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // An exam in progress stays on the computer it was started on. When that computer breaks
  // down, the lecturer lets it move: for 30 minutes, the next computer the student starts it on
  // carries on with the answers last saved, and the one before stops (exam_allow_move). Never
  // by itself: a student could give their exam to someone at another computer.
  async function allowMove(exam, row) {
    if (!row?.attempt || !requirePermission(canManage())) return;
    const who = row.code ? `exam code ${row.code}` : row.student?.full_name || row.student?.student_no || 'this student';
    const saved = row.attempt.draft_at ? ` (last saved at ${formatTime(row.attempt.draft_at)})` : '';
    const message = `Let ${who} carry on on another computer?\n\nFor the next 30 minutes, the next computer they start the exam on takes it over, with their answers so far${saved}. The computer they used until now stops.`;
    if (!(await confirmDialog(message, { title: 'Another Computer', okLabel: 'Allow', okIcon: 'fa-laptop' }))) return;
    try {
      await rpc('exam_allow_move', { p_exam_id: exam.id, p_who: row.code ? `code:${row.code}` : row.key });
      toast(`${who} can start the exam on another computer now`, 'ok');
      await refreshAfterChange(exam.id);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // In turns: a student who missed their group's time takes the exam with another group, for this
  // exam only (their group stays theirs), or back with their own.
  async function moveToGroup(exam, row, group) {
    if (!row?.student?.id || !requirePermission(canManage())) return;
    const who = row.student.full_name || row.student.email;
    const sitting = sittingsOf(exam).find(s => s.group === group);
    try {
      const moves = await rpc('exam_set_move', { p_exam_id: exam.id, p_student: row.student.id, p_group: group || null });
      exam.group_plan = { ...(exam.group_plan || {}), moves: moves || {} };
      toast(group ? `${who} takes it with ${groupLabel(group)}, ${formatShortWhen(sitting?.starts_at)}` : `${who} takes it with their own group again`, 'ok');
      renderRosterRows(exam);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // A new paper: the submission, its answers and grade are deleted (kept in the attempt's
  // record), and the student starts again with new questions and a new order.
  async function returnNewPaper(exam, sub) {
    if (!sub || !requirePermission(canManage())) return;
    const who = sub.student_name || `exam code ${sub.exam_code}`;
    const open = examStatus(exam).key === 'open';
    const message = `Give ${who} a new paper? Their submission is deleted: their answers${sub.grades ? ', points and grade' : ''} are gone, and they start the exam again with new questions${hasPool(exam.questions) ? ' drawn from the pool' : ''} in a new order.`
      + (open ? '' : '\n\nThe exam has ended: extend its duration in Settings so they can take it.')
      + '\n\nThis cannot be undone.';
    if (!(await confirmDialog(message, { title: 'New Paper', okLabel: 'Delete and give a new paper', danger: true, okIcon: 'fa-file-circle-plus' }))) return;
    try {
      await rpc('exam_return_new_paper', { p_id: sub.id });
      toast(`New paper for ${who}`, 'ok');
      await refreshAfterChange(exam.id);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  async function deleteSubmission(exam, sub) {
    const who = sub.student_name || sub.exam_code || 'this student';
    const manual = sub.source === 'manual';
    if (!(await confirmDialog(manual ? `Remove the grade entered for ${who}?` : `Delete the submission from ${who}? Its answers and grades are lost.`,
      { title: manual ? 'Remove Grade' : 'Delete Submission', okLabel: manual ? 'Remove' : 'Delete', danger: true, okIcon: 'fa-trash-can' }))) return;
    try {
      await rpc('exam_delete_submission', { p_id: sub.id });
      toast(manual ? 'Grade removed' : 'Submission deleted', 'ok');
      await refreshAfterChange(exam.id);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // ── Uploaded files (Storage) ──
  // The file a student gave as a question's answer: the one the answer names, else (an answer
  // lost at the deadline, say) their last upload for that question.
  function answerFile(sub, n) {
    const files = (sub.files || []).filter(f => f.question === n);
    const named = sub.answers?.[`ans-${n}`]?.upload;
    return files.find(f => f.id === named) || (named ? null : files[files.length - 1]) || null;
  }

  async function downloadBlob(path) {
    const { data, error } = await sb.storage.from(UPLOAD_BUCKET).download(path);
    if (error) throw new Error(error.message || 'The file could not be downloaded');
    return data;
  }

  function saveBlob(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  async function downloadUpload(btn) {
    btn.disabled = true;
    try { saveBlob(await downloadBlob(btn.dataset.fileDownload), btn.dataset.fileName); }
    catch (error) { toast(`Could not download ${btn.dataset.fileName}: ${error.message}`, 'err'); }
    finally { btn.disabled = false; }
  }

  // Removes every stored file of the exam through Storage, 100 at a time.
  async function removeExamFiles(exam) {
    const paths = await rpc('exam_upload_paths', { p_exam_id: exam.id });
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await sb.storage.from(UPLOAD_BUCKET).remove(paths.slice(i, i + 100));
      if (error) throw new Error(`The uploaded files could not be deleted: ${error.message}`);
    }
    return paths.length;
  }

  async function deleteFiles(exam) {
    if (!(await confirmDialog(`Delete the ${exam.file_count} file${exam.file_count === 1 ? '' : 's'} students uploaded for "${examTitle(exam)}" (${formatBytes(exam.file_bytes)})?\n\nDownload them first if needed (Grades page). Grades stay.`,
      { title: 'Delete Uploaded Files', okLabel: 'Delete files', danger: true, okIcon: 'fa-trash-can' }))) return;
    try {
      const n = await removeExamFiles(exam);
      toast(`${n} file${n === 1 ? '' : 's'} deleted`, 'ok');
      await refreshAfterChange(exam.id);
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // ── What the exam page recorded (exam/js/integrity.js and signals.js) ──
  // Leaving the page, and what points to answers from somewhere else: text or an image that
  // appeared in the clipboard, text pasted in, a program answering, hidden parts of a question
  // used, a browser extension on the page, answers given in a rush. From the submission; while
  // the exam is taken, from the attempt (as of the page's last check-in, without the answers'
  // times), so it shows as it happens. A leave the lecturer dismisses as accidental
  // (exam_set_review) is no longer counted.
  const LEAVE_HOW = { tab: 'Another tab, or the browser minimised', window: 'Clicked outside the window, or another program',
    reload: 'Page reloaded or closed, or signed out', device: 'Moved to another computer', fullscreen: 'Left full screen',
    screenshot: 'Screenshot keys (Print Screen, or Windows+Shift+S)' };
  // Listed, not counted as leaving, and without a countdown: short interruptions (under 5
  // seconds with the page still in sight: a pop-up, a notification closed; the first 3 in an
  // exam), and leaving from the page of file questions, where it is allowed.
  // What the exam page saw around each leave (integrity.js, from 2026-11-17), as short lines
  // under it. No web page is told which program or site took the focus: these are the clues.
  const KEY_CLUES = [
    [/^Alt(\+Shift)?\+Tab$/, 'Alt+Tab: switched to another program'],
    [/^Alt$/, 'Alt pressed: Alt+Tab, another program'],
    [/^(Win|Cmd)\+Tab$/, 'Windows+Tab: the open windows'],
    [/^(Win|Cmd)\+D$/, 'Windows+D: the desktop'],
    [/^(Win|Cmd)(\+Shift)?$/, 'Windows key: the Start menu or another window'],
    [/^Ctrl(\+Shift)?\+(T|N|W|Tab|PageUp|PageDown|\d)$/, '%: a browser shortcut, another tab'],
    [/^(Ctrl|Alt)/, '%: a shortcut'],
    [/^Esc$/, 'Esc pressed'],
    [/^(Shift\+)?Tab$/, 'Tab: the focus went to the browser\'s bar'],
  ];
  const MOUSE_CLUES = { in: 'Mouse stayed on the exam: a key, a pop-up or a notification',
    top: 'Mouse out at the top: the browser\'s tabs or address bar', bottom: 'Mouse out at the bottom: the taskbar',
    left: 'Mouse out at the left: another window or screen', right: 'Mouse out at the right: another window or screen' };
  function leaveClues(l, a, numbers) {
    const out = [];
    const name = id => (numbers.has(String(id)) ? `Question ${numbers.get(String(id))}` : 'a question');
    if (l.q) out.push(`On screen: ${name(l.q)}`);
    if (l.keys) {
      const hit = KEY_CLUES.find(([re]) => re.test(l.keys));
      out.push(hit ? hit[1].replace('%', l.keys) : `${l.keys} pressed`);
    }
    if (l.mouse && MOUSE_CLUES[l.mouse]) out.push(MOUSE_CLUES[l.mouse]);
    if (Number(l.share)) out.push(`Browser on ${Math.round(l.share)}% of the screen: room for another window`);
    if (l.win === 'resized') out.push('Window resized while away');
    else if (l.win === 'moved') out.push('Window moved while away');
    // After coming back: new text in the clipboard, the first answer, a paste (on the server's
    // clock, as the answers' times and the notes are).
    const clock = Number(a?.clock) || 0;
    const from = Date.parse(l.from) + clock, to = Date.parse(l.to) + clock;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return out;
    const short = text => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 60)}…` : t; };
    notesOf(a, 'clipboard').forEach(n => {
      const t = Date.parse(n.at);
      if (t >= from - 2000 && t <= to + 20000) out.push(n.image ? 'Clipboard on return: a new image (a screenshot)' : `Clipboard on return: “${short(n.text)}”`);
    });
    const first = (Array.isArray(a?.times) ? a.times : []).map(([t, id]) => ({ t: Number(t) * 1000, id: String(id) }))
      .filter(p => p.t >= to - 1000 && p.t <= to + 120000).sort((p, q) => p.t - q.t)[0];
    if (first) out.push(`Then answered ${name(first.id)}${l.q && String(l.q) === first.id ? ' (the one on screen)' : ''}, ${Math.max(0, Math.round((first.t - to) / 1000))} s later`);
    notesOf(a, 'paste').forEach(n => {
      const t = Date.parse(n.at);
      if (t >= to - 1000 && t <= to + 120000) out.push(`Pasted into ${name(n.q)}, ${Math.max(0, Math.round((t - to) / 1000))} s later`);
    });
    return out;
  }
  const briefLeaves = a => (a?.leaves || []).filter(l => l.brief).length;
  const allowedLeaves = a => (a?.leaves || []).filter(l => l.allowed);
  const BURST_GAP = 7, BURST_MIN = 6; // answers at most this many seconds apart, this many in a row
  const mayReview = () => canManage() || EX.access === 'grade';

  // A line of the Integrity column: a dot in the colour of what it says, and the details on a
  // click when there are any.
  function subFlagHtml(text, kind, action, title = '') {
    return action ? `<button type="button" class="sub-flag is-${kind}" data-sub-action="${action}" title="${x(title)}">${x(text)}</button>`
      : `<span class="sub-flag is-${kind}"${title ? ` title="${x(title)}"` : ''}>${x(text)}</span>`;
  }

  // A row's record: its submission's, else its attempt's so far. who: as exam_set_review takes
  // it. Null: nothing recorded (a grade entered by hand, an exam not begun).
  function recordOf(exam, r) {
    const s = r?.sub;
    if (s) {
      return s.source === 'manual' ? null : { a: s.activity || {}, review: s.review || null, who: s.exam_code ? `code:${s.exam_code}` : s.student_no,
        name: subName(s), sub: s, attempt: r.attempt || null, questions: subQuestions(exam, s) };
    }
    const i = r?.attempt?.integrity;
    if (!i || typeof i !== 'object') return null;
    return { live: true, who: r.attempt.who, name: r.code || r.student?.full_name || r.student?.email || '', review: r.attempt.review || null, attempt: r.attempt,
      questions: hasPool(exam.questions) ? [] : exam.questions || [],
      a: { count: Math.round(Number(i.count) || 0), total_seconds: Math.round(Number(i.total) || 0), leaves: Array.isArray(i.leaves) ? i.leaves : [],
        cooldown: settingsOf(exam).leave === 'cooldown', cooldown_seconds_total: Math.round(Number(i.cooldownTotal) || 0), fullscreen: i.fullscreen,
        times: i.times, notes: i.notes, clipboard: i.clipboard, automated: i.automated, clock: Number(i.clock) || 0, screens: i.screens,
        away: i.away && !i.away.free ? i.away : null } };
  }

  // The leaves counted, less those dismissed.
  function leavesOf(a, review) {
    const off = new Set(Array.isArray(review?.dismissed) ? review.dismissed : []);
    const gone = (a?.leaves || []).filter(l => !l.brief && !l.allowed && off.has(l.from));
    return { off, dismissed: gone.length, count: Math.max(0, (a?.count || 0) - gone.length),
      seconds: Math.max(0, (Number(a?.total_seconds) || 0) - gone.reduce((sum, l) => sum + (Number(l.seconds) || 0), 0)) };
  }
  const notesOf = (a, kind) => a?.notes?.[kind]?.list || [];
  const noteCount = (a, kind) => a?.notes?.[kind]?.n || 0;
  // A question's id as the exam page records it, and its number here.
  function questionNumbers(questions = []) {
    const numbers = new Map(), types = new Map();
    let number = 0;
    questions.forEach((q, i) => {
      if (!q || q.type === 'text_only') return;
      const id = String(q.id || `n${i + 1}`);
      numbers.set(id, ++number);
      types.set(id, q.type);
    });
    return { numbers, types };
  }

  // The longest run of first answers given one after another (at most BURST_GAP seconds apart;
  // True or False left out: those are read in a moment): { n, seconds, from }, or null under
  // BURST_MIN.
  function answerBurst(a, questions = []) {
    const { types } = questionNumbers(questions);
    const first = new Map();
    (Array.isArray(a?.times) ? a.times : []).forEach(([t, id]) => { if (!first.has(id) && types.get(id) !== 'true_false') first.set(id, Number(t)); });
    const list = [...first.values()].filter(Number.isFinite).sort((p, q) => p - q);
    let best = null, start = 0;
    for (let i = 1; i <= list.length; i++) {
      if (i < list.length && list[i] - list[i - 1] <= BURST_GAP) continue;
      const n = i - start;
      if (n >= BURST_MIN && (!best || n > best.n)) best = { n, seconds: list[i - 1] - list[start], from: list[start] * 1000 };
      start = i;
    }
    return best;
  }

  // The Integrity column's lines for a record: each opens the record.
  function recordFlagsHtml(rec) {
    if (!rec) return '';
    const { a, review } = rec;
    const flags = [];
    const flag = (text, kind, title) => flags.push(subFlagHtml(text, kind, 'activity', title));
    if (!rec.live && a.count == null) flags.push(subFlagHtml('Leaving not recorded', 'muted'));
    else {
      const left = leavesOf(a, review), allowed = allowedLeaves(a).length;
      if (left.count) flag(`Left ${left.count}×, ${formatSeconds(left.seconds)}`, 'warn', `Left the page ${left.count === 1 ? 'once' : `${left.count} times`}: when and for how long`);
      else if (left.dismissed) flag(`${left.dismissed} dismissed`, 'plain', 'Left the page, dismissed as accidental');
      // Nothing counted: only time away from the file uploads page, where it is allowed (short
      // interruptions alone are pop-ups and notifications, not worth a line).
      else if (allowed) flag(`File page: away ${allowed}×`, 'plain', 'Away from the file uploads page, where it is allowed: when and for how long');
    }
    if (a.away) flag('Away now', 'warn', 'Not on the exam page at its last check-in');
    // Submitted, the device's own line says so (Second screen); while taking it, this one.
    if (a.screens && rec.live) flag('Second screen', 'warn', 'A second screen is connected');
    const n = kind => noteCount(a, kind);
    if (n('hidden')) flag(`Hidden answer ${n('hidden')}×`, 'warn', 'Chose an option, or gave an answer, that only a program reading the page finds');
    if (n('program')) flag(`Program ${n('program')}×`, 'warn', 'Answers changed by a program, not by the mouse or keyboard');
    if (a.automated) flag('Automated browser', 'warn', 'The browser was driven by a program');
    if (n('clipboard')) flag(`Clipboard ${n('clipboard')}×`, 'warn', 'Text or an image from outside the exam appeared in the clipboard');
    if (n('paste')) flag(`Pasted ${n('paste')}×`, 'warn', 'Pasted text that was not copied in the exam');
    if (a.clipboard === 'refused') flag('Clipboard check off', 'plain', 'The student did not allow the clipboard check');
    const burst = answerBurst(a, rec.questions);
    if (burst) flag(`${burst.n} answers in ${formatSeconds(burst.seconds)}`, 'warn', 'One after another: copied from somewhere, or worked out on paper first');
    if (n('added')) flag('Extension', 'plain', 'A browser extension put something on the exam page');
    return flags.join('');
  }

  // The same, as the Integrity column's filter lists it: what kinds of things there are.
  function integrityKinds(exam, r) {
    const s = r.sub, rec = recordOf(exam, r), kinds = [];
    if (rec) {
      const { a, review } = rec, left = leavesOf(a, review), n = kind => noteCount(a, kind);
      if (left.count || a.away) kinds.push('Left the page');
      else if (left.dismissed) kinds.push('Dismissed');
      if (n('hidden') || n('program') || a.automated) kinds.push('A program');
      if (n('clipboard') || n('paste')) kinds.push('Clipboard or pasting');
      if (answerBurst(a, rec.questions)) kinds.push('Answers in a rush');
      if (n('added')) kinds.push('Extension');
      if ((a.screens && rec.live) || s?.fingerprint?.extendedScreen) kinds.push('Second screen');
    }
    if (s && s.source !== 'manual') {
      const ips = ipsOf(s), classIp = classNetwork(EX.submissions);
      if (classIp && ips.some(ip => ip !== classIp)) kinds.push('Other network');
      if (devicesOf(s).length > 1) kinds.push('Several devices');
      if (s.delivery?.by === 'server') kinds.push('Not on the page at the end');
      else if (s.delivery?.last_online) kinds.push('Sent after being offline');
    }
    return kinds;
  }

  // The record, in a dialog: the exam along a line, then each kind of thing recorded.
  let _recordKey = null;
  function showRecord(exam, row) {
    const rec = recordOf(exam, row);
    if (!rec) return;
    _recordKey = row.key;
    const ov = overlay('exam-info');
    ov.title(`Exam Record: ${rec.name}`);
    ov.body.innerHTML = `<div class="formatted-content">${recordHtml(exam, rec)}</div>`;
    ov.foot.innerHTML = '';
    ov.body.onclick = e => {
      const btn = e.target.closest('[data-leave]');
      if (btn) dismissLeave(exam.id, btn.dataset.leave, btn.dataset.dismiss === '1');
    };
    ov.open();
  }

  // Dismisses a leave as accidental (or counts it again): saved, then the dialog and the list
  // show it.
  async function dismissLeave(examId, from, dismiss) {
    const exam = examById(examId);
    const row = exam && rosterOf(exam).find(r => r.key === _recordKey);
    const rec = row && recordOf(exam, row);
    if (!rec || !mayReview()) return;
    const list = new Set(Array.isArray(rec.review?.dismissed) ? rec.review.dismissed : []);
    if (dismiss) list.add(from);
    else list.delete(from);
    const review = { dismissed: [...list] };
    try {
      await rpc('exam_set_review', { p_exam_id: exam.id, p_who: rec.who, p_review: review });
    } catch (error) {
      return toast(/not installed/i.test(error.message || '') ? 'Dismissing needs the update: run supabase/exams/2-functions.sql in Supabase' : `Not saved: ${error.message}`, 'err');
    }
    if (rec.sub) rec.sub.review = review;
    if (rec.attempt) rec.attempt.review = review;
    if (EX.view === 'submissions' && EX.examId === exam.id) {
      renderRosterRows(exam);
      updateRosterCounts(exam);
    }
    const body = document.getElementById('exam-info-body');
    const shown = body?.closest('.modal-overlay.open') && _recordKey === row.key;
    if (!shown) return;
    const top = body.scrollTop, views = ownViews(body);
    body.innerHTML = `<div class="formatted-content">${recordHtml(exam, recordOf(exam, row))}</div>`;
    restoreOwnViews(body, views);
    body.scrollTop = top;
  }

  function recordHtml(exam, rec) {
    const { a, review } = rec;
    const { numbers } = questionNumbers(rec.questions);
    const questionOf = n => (numbers.has(String(n.q)) ? `Question ${numbers.get(String(n.q))}` : 'A question');
    const when = iso => (iso ? formatTime(iso) : '');
    const head = title => `<h4 class="exam-net-head">${title}</h4>`;
    const table = (columns, rows) => `<div class="data-table-container exam-net-table"><table class="data-table">
      ${ownHeadsHtml(columns, rows.length)}<tbody>${rows.join('')}</tbody></table></div>`;
    const more = kind => (noteCount(a, kind) > notesOf(a, kind).length ? `<p class="form-hint">Only the first ${notesOf(a, kind).length} of ${noteCount(a, kind)} are listed.</p>` : '');
    const kept = n => `${x(n.text || '')}${n.length > (n.text || '').length ? `<span class="exam-muted"> … (${NUMBER.format(n.length)} characters)</span>` : ''}`;
    const parts = [];
    if (rec.live) parts.push(`<p class="form-hint">Still taking the exam: this is as of the page's last check-in${rec.attempt.last_seen ? `, at ${x(when(rec.attempt.last_seen))}` : ''}.</p>`);
    parts.push(timelineHtml(rec, numbers));
    parts.push(head('Leaving the page') + leavesHtml(a, review, rec.live, numbers));

    const burst = answerBurst(a, rec.questions);
    if (burst) parts.push(`${head('Answers in a rush')}<p><strong>${burst.n} answers in ${x(formatSeconds(burst.seconds))}</strong>, from ${x(when(new Date(burst.from).toISOString()))}: one after another, each within ${BURST_GAP} seconds of the last. Copied from somewhere, or worked out on paper first.</p>`);

    const clips = [...notesOf(a, 'clipboard').map(n => ({ ...n, kind: 'clipboard' })), ...notesOf(a, 'paste').map(n => ({ ...n, kind: 'paste' }))]
      .sort((p, q) => String(p.at).localeCompare(String(q.at)));
    const clipState = { on: 'The clipboard was checked during the exam.', refused: 'The student did not allow the clipboard check.',
      unavailable: 'This browser cannot check the clipboard (only Chrome and Edge can).' }[a.clipboard] || '';
    if (clips.length || a.clipboard === 'refused') {
      parts.push(`${head('Clipboard and pasting')}${clipState ? `<p>${clipState}</p>` : ''}
        ${clips.length ? table(['At', { label: 'What', filter: true }, 'The text'], clips.map(n => `<tr><td data-v="${x(String(Date.parse(n.at) || ''))}">${x(when(n.at))}</td>
          <td>${n.kind === 'paste' ? `Pasted into ${x(questionOf(n))}: not copied in the exam` : n.image ? 'An image appeared in the clipboard (a screenshot)' : 'Text from outside appeared in the clipboard'}</td>
          <td class="rec-text">${n.image ? '' : kept(n)}</td></tr>`)) : ''}${more('clipboard')}${more('paste')}`);
    }

    const HOW = { option: 'Chose an option that is not on the screen', text: 'Gave an answer that is hidden in the page',
      click: 'Answered by a click that no mouse or keyboard made', event: 'Answer changed by a program', direct: 'Answer changed with nothing pressed' };
    const programs = [...notesOf(a, 'hidden'), ...notesOf(a, 'program')].sort((p, q) => String(p.at).localeCompare(String(q.at)));
    if (programs.length || a.automated) {
      parts.push(`${head('A program answering')}
        ${a.automated ? '<p>The browser was driven by a program (automation).</p>' : ''}
        ${programs.length ? `<p class="form-hint">Each question holds an option or an answer that people cannot see: only a program reading the page finds it.</p>
        ${table(['At', { label: 'What', filter: true }, { label: 'Where', filter: true }], programs.map(n => `<tr><td data-v="${x(String(Date.parse(n.at) || ''))}">${x(when(n.at))}</td><td>${x(HOW[n.how] || n.how || '')}</td><td>${x(questionOf(n))}</td></tr>`))}` : ''}${more('hidden')}${more('program')}`);
    }

    const added = notesOf(a, 'added');
    if (added.length) parts.push(`${head('Extensions')}<p>A browser extension put these on the exam page: ${added.map(n => `<code>${x(n.what || '')}</code>`).join(', ')}.</p>`);
    return parts.filter(Boolean).join('');
  }

  // Leaving the page: how often and how long, then each time, with Dismiss for the accidental.
  function leavesHtml(a, review, live = false, numbers = new Map()) {
    const brief = briefLeaves(a);
    const noFullscreen = (a?.fullscreen === 'unavailable' ? '<p class="form-hint">Full screen was not available in this student\'s browser: the exam was taken without it.</p>' : '')
      + (a?.screens ? '<p>This computer had <strong>more than one screen</strong>.</p>' : '');
    const allowed = allowedLeaves(a);
    const nowClues = a?.away?.clues ? leaveClues({ ...a.away.clues, box: undefined }, a, numbers) : [];
    const awayNow = a?.away ? `<p><strong>Away from the page</strong> at its last check-in.</p>${nowClues.length ? `<ul class="rec-clues">${nowClues.map(c => `<li>${x(c)}</li>`).join('')}</ul>` : ''}` : '';
    if (!a?.count && !brief && !allowed.length) return `${awayNow || `<p class="exam-muted">${live ? 'Has not left the exam page.' : 'The student never left the exam page.'}</p>`}${noFullscreen}`;
    const left = leavesOf(a, review);
    const clock = Number(a.clock) || 0;
    const may = mayReview();
    const note = (l, off) => (l.brief ? ' (short: not counted)' : l.allowed ? ' (on the file uploads page: allowed)' : off ? ' (dismissed: not counted)' : '');
    let anyClues = false;
    const rows = (a.leaves || []).map(l => {
      const counted = !l.brief && !l.allowed, off = counted && left.off.has(l.from);
      const clues = leaveClues(l, a, numbers);
      if (clues.length) anyClues = true;
      const how = [LEAVE_HOW[l.how] || l.how, off ? 'Dismissed' : counted ? '' : 'Not counted'].filter(Boolean).join('|');
      return `<tr${!counted || off ? ' class="exam-muted"' : ''}><td data-v="${x(String(Date.parse(l.from) || ''))}">${x(l.from ? formatTime(new Date(Date.parse(l.from) + clock).toISOString()) : '')}</td><td data-v="${Number(l.seconds) || 0}">${x(formatSeconds(l.seconds))}</td>
        <td data-f="${x(how)}">${x(LEAVE_HOW[l.how] || l.how || '')}${note(l, off)}${clues.length ? `<ul class="rec-clues">${clues.map(c => `<li>${x(c)}</li>`).join('')}</ul>` : ''}</td>
        ${may ? `<td class="rec-act">${counted && l.from ? `<button type="button" class="btn-sm btn-secondary" data-leave="${x(l.from)}" data-dismiss="${off ? 0 : 1}" title="${off ? 'Count it again' : 'Accidental: do not count it'}">${off ? 'Count again' : 'Dismiss'}</button>` : ''}</td>` : ''}</tr>`;
    }).join('');
    const listed = (a.leaves || []).length - brief - allowed.length;
    const allowedSeconds = allowed.reduce((sum, l) => sum + (Number(l.seconds) || 0), 0);
    return `${left.count ? `<p>Left the page <strong>${left.count} time${left.count === 1 ? '' : 's'}</strong>, <strong>${x(formatSeconds(left.seconds))}</strong> in total${a.cooldown ? `, with a countdown each time (${x(formatSeconds(a.cooldown_seconds_total || 0))} locked in all)` : ''}.</p>` : '<p>Nothing counted as leaving the exam page.</p>'}
      ${left.dismissed ? `<p><strong>${left.dismissed} dismissed</strong> as accidental: not counted.</p>` : ''}${awayNow}
      ${brief ? `<p><strong>${brief} short interruption${brief === 1 ? '' : 's'}</strong>: under 5 seconds, the page still in sight (a pop-up, a click outside). Not counted (the first 3).</p>` : ''}
      ${allowed.length ? `<p><strong>Away from the file uploads page ${allowed.length === 1 ? 'once' : `${allowed.length} times`}</strong>, ${x(formatSeconds(allowedSeconds))} in all: allowed there. Not counted.</p>` : ''}
      <div class="data-table-container exam-net-table"><table class="data-table">${ownHeadsHtml(['Left at', 'Away for', { label: 'How', filter: true }, ...(may ? [{ label: '', hidden: 'Dismiss' }] : [])], (a.leaves || []).length)}<tbody>${rows}</tbody></table></div>
      ${anyClues ? '<p class="form-hint">No web page is told which program or site a student went to. Under each time: what the exam page saw just before and after.</p>' : ''}
      ${listed < a.count ? `<p class="form-hint">Only the first ${a.leaves.length} are listed.</p>` : ''}${noFullscreen}`;
  }

  // The exam along a line, from the first thing recorded to the last (or the submission): a
  // tick for each answer (fainter when it changes one), a band for each time away (grey when
  // dismissed or not counted), a dot for what else was recorded.
  function timelineHtml(rec, numbers) {
    const { a, review } = rec;
    const clock = Number(a.clock) || 0;
    const off = leavesOf(a, review).off;
    const answers = (Array.isArray(a.times) ? a.times : []).map(([t, id]) => ({ t: Number(t) * 1000, id: String(id) })).filter(p => Number.isFinite(p.t));
    const leaves = (a.leaves || []).map(l => ({ l, from: Date.parse(l.from) + clock, to: Date.parse(l.to) + clock })).filter(p => Number.isFinite(p.from) && Number.isFinite(p.to));
    const MARKS = { clipboard: 'The clipboard', paste: 'Pasted', hidden: 'A hidden answer', program: 'A program' };
    const marks = Object.keys(MARKS).flatMap(kind => notesOf(a, kind).map(n => ({ kind, t: Date.parse(n.at) }))).filter(p => Number.isFinite(p.t));
    const all = [...answers.map(p => p.t), ...leaves.flatMap(p => [p.from, p.to]), ...marks.map(p => p.t)];
    if (all.length < 2) return '';
    const start = Math.min(...all);
    let end = Math.max(...all, Date.parse(rec.sub?.submitted_at) || 0);
    if (end - start < 60000) end = start + 60000;
    const at = t => `${Math.max(0, Math.min(100, (t - start) / (end - start) * 100)).toFixed(2)}%`;
    const clockTime = t => formatTime(new Date(t).toISOString());
    const seen = new Set();
    const ticks = answers.map(p => {
      const first = !seen.has(p.id);
      seen.add(p.id);
      return `<span class="rec-tick${first ? '' : ' is-change'}" style="left:${at(p.t)}" title="${x(`${clockTime(p.t)}: ${numbers.has(p.id) ? `Question ${numbers.get(p.id)}` : 'an answer'}${first ? '' : ', changed'}`)}"></span>`;
    }).join('');
    const bands = leaves.map(p => {
      const soft = p.l.brief || p.l.allowed || off.has(p.l.from);
      return `<span class="rec-band${soft ? ' is-soft' : ''}" style="left:${at(p.from)};width:max(3px, ${((p.to - p.from) / (end - start) * 100).toFixed(2)}%)" title="${x(`${clockTime(p.from)}: away ${formatSeconds(p.l.seconds)}${soft ? ', not counted' : ''}`)}"></span>`;
    }).join('');
    const dots = marks.map(p => `<span class="rec-dot" style="left:${at(p.t)}" title="${x(`${clockTime(p.t)}: ${MARKS[p.kind]}`)}"></span>`).join('');
    return `<div class="rec-line" role="img" aria-label="The exam along a line: answers, time away and what else was recorded">
        <div class="rec-track">${bands}${ticks}${dots}</div>
        <div class="rec-axis"><span>${x(clockTime(start))}</span><span>${x(clockTime(end))}</span></div>
        <div class="rec-key">${answers.length ? '<span><i class="rec-tick"></i>Answer</span><span><i class="rec-tick is-change"></i>Changed</span>' : ''}${leaves.length ? '<span><i class="rec-band"></i>Away</span>' : ''}${marks.length ? '<span><i class="rec-dot"></i>Clipboard or a program</span>' : ''}</div>
      </div>`;
  }

  // ── Networks and devices (recorded with each start, check-in, upload and submission) ──
  const ipsOf = sub => [...new Set((sub.network || []).map(n => n.ip).filter(Boolean))];
  const devicesOf = sub => [...new Set((sub.network || []).map(n => n.device).concat(sub.fingerprint?.deviceId || []).filter(Boolean))];

  // The class's network: the address most submissions came from (two at least).
  function classNetwork(subs) {
    const counts = new Map();
    subs.forEach(s => ipsOf(s).forEach(ip => counts.set(ip, (counts.get(ip) || 0) + 1)));
    const [ip, n] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
    return n >= 2 ? ip : null;
  }

  function networkCellHtml(sub, classIp) {
    const ips = ipsOf(sub);
    let label, kind = 'plain';
    if (!ips.length) { label = 'No network'; kind = 'muted'; }
    else if (classIp && ips.every(ip => ip === classIp)) { label = 'Class network'; kind = 'ok'; }
    else if (classIp) { label = ips.includes(classIp) ? `Class and ${ips.length - 1} other network${ips.length === 2 ? '' : 's'}` : 'Other network'; kind = 'warn'; }
    else label = ips.length === 1 ? `Network ${ips[0]}` : `${ips.length} networks`;
    const devices = devicesOf(sub).length;
    if (devices > 1) kind = 'warn';
    return subFlagHtml(`${label}${devices > 1 ? `, ${devices} devices` : ''}`, kind, ips.length ? 'network' : '', ips.length ? 'Networks, provider, place and device' : 'The network was not recorded');
  }

  // "Edge 156, Windows" from a user agent.
  function describeAgent(ua) {
    if (!ua) return '';
    const browser = [[/Edg\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/Firefox\/(\d+)/, 'Firefox'], [/Chrome\/(\d+)/, 'Chrome'], [/Version\/(\d+).*Safari/, 'Safari']]
      .map(([re, name]) => (re.test(ua) ? `${name} ${ua.match(re)[1]}` : null)).find(Boolean) || 'A browser';
    const system = [[/Windows NT/, 'Windows'], [/iPhone|iPad/, 'iOS'], [/Mac OS X/, 'macOS'], [/Android/, 'Android'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']]
      .find(([re]) => re.test(ua))?.[1] || '';
    return [browser, system].filter(Boolean).join(', ') + (/Mobi|iPhone|Android/.test(ua) ? ' (phone)' : '');
  }

  // Provider and place of an address, from ipwho.is (once per address).
  const IP_LOOKUPS = new Map();
  function lookUpIp(ip) {
    if (!IP_LOOKUPS.has(ip)) {
      IP_LOOKUPS.set(ip, fetch(`https://ipwho.is/${encodeURIComponent(ip)}`).then(r => r.json()).then(d => (d?.success ? d : null)).catch(() => null));
    }
    return IP_LOOKUPS.get(ip);
  }

  // Provider and place in the table cells marked [data-ip], looked up as they show.
  function fillPlaces(box) {
    box.querySelectorAll('.exam-net-place[data-ip]').forEach(async cell => {
      if (!cell.dataset.ip) return;
      const d = await lookUpIp(cell.dataset.ip);
      cell.classList.remove('exam-muted');
      cell.textContent = d ? [d.connection?.org || d.connection?.isp, [d.city, d.country].filter(Boolean).join(', ')].filter(Boolean).join(', ') : 'Could not look up';
    });
  }

  // What a browser said about itself and its computer, as [name, value] pairs.
  function deviceFacts(f, deviceId = '') {
    const tz = f.timezone || (f.timezoneOffset != null ? `UTC${f.timezoneOffset > 0 ? '−' : '+'}${Math.abs(f.timezoneOffset) / 60}` : '');
    // The browser names its system twice: the second only where the two disagree.
    const agent = describeAgent(f.ua), plain = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
    return [
      ['Browser and system', [agent, f.uaPlatform && !plain(agent).includes(plain(f.uaPlatform)) && `reports ${f.uaPlatform}`].filter(Boolean).join(', ')],
      ['Screen', f.screenRes && f.screenRes.split('x').slice(0, 2).join(' × ')], ['Window', f.windowInnerSize && f.windowInnerSize.replace('x', ' × ')],
      ['Time zone', tz], ['Language', f.lang], ['Graphics', f.webglRenderer], ['Connection', f.connection],
      ['Processor cores', f.cores], ['Device id', String(deviceId || '').slice(0, 8)],
    ].filter(([, v]) => v != null && v !== '' && v !== 'N/A');
  }
  const factsHtml = facts => `<dl>${facts.map(([k, v]) => `<dt>${x(k)}</dt><dd>${x(String(v))}</dd>`).join('')}</dl>`;

  // Where a submission was made from: each network and device, with the provider and place
  // looked up as this opens, and what the browser said about itself.
  function showNetwork(exam, sub) {
    const classIp = classNetwork(EX.submissions);
    const net = sub.network || [];
    const f = sub.fingerprint || {};
    const ips = ipsOf(sub), devices = devicesOf(sub);
    const others = ips.filter(ip => ip !== classIp);
    const summary = !net.length ? 'No network was recorded with this submission.'
      : `Taken from ${ips.length || 'an unknown'} network${ips.length === 1 ? '' : 's'} on ${devices.length} device${devices.length === 1 ? '' : 's'}${!classIp ? '.'
        : others.length ? `; ${others.length === ips.length ? 'none of them is' : `${others.length} of them ${others.length === 1 ? 'is' : 'are'} not`} the class network (the one most submissions came from).`
        : ', all on the class network (the one most submissions came from).'}`;
    // The same browser in another submission of this exam: the same computer.
    const sharing = EX.submissions.filter(o => o.id !== sub.id && devicesOf(o).some(d => devices.includes(d))).map(o => o.student_name || o.exam_code);
    const rows = net.map(n => `<tr>
        <td><strong>${x(n.ip || 'Unknown')}</strong>${n.ip && classIp ? (n.ip === classIp ? ' <span class="badge exam-badge-graded">Class network</span>' : ' <span class="badge exam-badge-late">Other network</span>') : ''}</td>
        <td class="exam-net-place exam-muted" data-ip="${x(n.ip || '')}">${n.ip ? 'Looking up…' : ''}</td>
        <td>${x(describeAgent(n.agent))}</td>
        <td data-v="${x(String(Date.parse(n.first) || ''))}">${n.first ? `${x(formatTime(n.first))} to ${x(formatTime(n.last))}` : ''}</td>
        <td data-v="${Number(n.calls) || 1}">${x(String(n.calls || 1))}</td></tr>`).join('');
    const facts = deviceFacts(f, devices[0]);
    showInfo(`Network and device: ${sub.student_name || sub.exam_code}`, `
      <p>${x(summary)}</p>
      <div class="data-table-container exam-net-table"><table class="data-table">
        ${ownHeadsHtml(['Network (IP address)', 'Provider and place', { label: 'Browser', filter: true }, 'Used', 'Check-ins'], net.length)}
        <tbody>${rows || '<tr><td colspan="5" class="table-message">Not recorded: submitted before networks were recorded.</td></tr>'}</tbody></table></div>
      ${sharing.length ? `<p class="exam-edit-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>The same browser also took this exam for: ${x(sharing.join(', '))}. That is one computer, unless it was shared in turns.</span></p>` : ''}
      ${facts.length ? `<h4 class="exam-net-head">Device</h4>${factsHtml(facts)}` : ''}
      <p class="form-hint exam-net-note">Provider and place are approximate, from the IP address.</p>
      ${Object.keys(f).length ? `<details class="exam-net-raw"><summary>Everything the browser reported</summary>${jsonListHtml(f)}</details>` : ''}`);
    fillPlaces(document.getElementById('exam-info-body'));
  }

  // For grading and the PDFs: the networks in a line.
  function networkLine(sub) {
    const ips = ipsOf(sub);
    if (!ips.length) return '';
    const classIp = classNetwork(EX.submissions);
    return ips.map(ip => (classIp ? `${ip} (${ip === classIp ? 'class network' : 'other network'})` : ip)).join(', ');
  }

  // Reloads counts and the submissions list after a change.
  async function refreshAfterChange(examId) {
    try { await loadCourse(EX.course, EX.isArchive); } catch { }
    if (onGradingPage()) {
      try {
        const [subs, attempts] = await Promise.all([rpc('exam_submissions', { p_exam_id: examId }), rpc('exam_attempts', { p_exam_id: examId }).catch(() => EX.attempts)]);
        EX.submissions = subs;
        EX.attempts = attempts || [];
      } catch { }
      return;
    }
    if (S.section === 'exams' && EX.view === 'submissions') await showSubmissions(examId);
  }

  function showInfo(title, html) {
    const ov = overlay('exam-info');
    ov.title(title);
    ov.body.onclick = null;
    ov.body.innerHTML = `<div class="formatted-content">${html}</div>`;
    ov.foot.innerHTML = '';
    ov.open();
  }

  function jsonListHtml(data) {
    if (!data || typeof data !== 'object' || !Object.keys(data).length) return '<p class="exam-muted">Nothing recorded.</p>';
    return '<dl>' + Object.entries(data).map(([key, value]) => `<dt>${x(key)}</dt><dd>${value == null ? '<em>empty</em>'
      : typeof value === 'object' ? `<pre>${x(JSON.stringify(value, null, 2))}</pre>` : xh(String(value)).replace(/\n/g, '<br>')}</dd>`).join('') + '</dl>';
  }


  // ── Statistics: how the exam went ──
  // From the submissions, for the lecturer: the grades' spread on the exam's base (from the
  // graded ones), then each question in the exam's order with its average points, how many got
  // full points and how many left it without an answer, and what they answered: how many chose
  // each option (the correct ones in green), or the commonest short and numeric answers (marked
  // when the key accepts them). A wrong option chosen more than the right one, a common answer
  // the key does not accept, or a question nearly everyone lost points on is pointed out: often
  // a slip in the key or in the question. Answers count before grading; nothing here is saved.
  async function showStats(examId, body = document.getElementById('section-body')) {
    const exam = examById(examId);
    if (!exam || !canManage()) return;
    // Coming from its grades (or back to this view), the submissions in hand show at once, and
    // fresh ones replace them as they arrive.
    const held = EX.examId === examId && (EX.view === 'submissions' || EX.view === 'stats') && Array.isArray(EX.submissions);
    EX.view = 'stats';
    EX.examId = examId;
    body.onclick = onExamsClick;
    body.oninput = body.onkeydown = body.onpaste = body.ondragover = body.ondragleave = body.ondrop = null;
    // One group's statistics (the same choice as on the grades).
    body.onchange = e => {
      if (S.section !== 'exams' || EX.view !== 'stats' || e.target.id !== 'stats-group') return;
      setGroupFilter(e.target.value);
      renderStats(body, examById(EX.examId));
    };
    if (held) renderStats(body, exam);
    else body.innerHTML = loadingHtml(exam, 'stats', 'Working out the statistics…');
    let subs = null;
    try {
      subs = await rpc('exam_submissions', { p_exam_id: examId });
    } catch (error) {
      if (!held) toast(error.message, 'err');
    }
    if (S.section !== 'exams' || EX.examId !== examId || EX.view !== 'stats') return;
    if (subs) EX.submissions = subs;
    else if (!held) EX.submissions = [];
    if (subs || !held) renderStats(body, exam);
  }

  // One question across submissions: a pool question by its pool id, else by its id (else its
  // place), so each student's own draw and order still meet in one row.
  const sameQuestionKey = (q, i) => (q?.pool ? `pool:${q.pool.id}` : q?.id ? `id:${q.id}` : `n:${i}`);
  const gradeNumber = (g, base) => {
    const total = parseFloat(g?.totalScore), max = parseFloat(g?.maxScore);
    if (!Number.isFinite(total)) return null;
    return Number.isFinite(max) && max > 0 ? total / max * base : total;
  };
  const meanOf = list => list.reduce((sum, v) => sum + v, 0) / list.length;
  function medianOf(list) {
    const sorted = [...list].sort((a, b) => a - b), mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  const letterOf = i => String.fromCharCode(97 + i);
  // No answer: nothing, not sent, or blanks all left empty.
  const isEmptyAnswer = given => given == null || given === '' || given === UNCONFIRMED
    || (Array.isArray(given) && given.every(v => !String(v ?? '').trim()));

  // Each question's numbers, in the exam's order (a pool question where it was first drawn).
  function questionStats(exam, subs = EX.submissions || []) {
    const rows = new Map();
    for (const sub of subs.filter(s => s.source !== 'manual')) {
      const answers = sub.answers || {}, marks = sub.grades?.questionGrades || {};
      subQuestions(exam, sub).forEach((q, i) => {
        if (!q || q.type === 'text_only') return;
        const n = i + 1, key = sameQuestionKey(q, i);
        let st = rows.get(key);
        if (!st) {
          st = { key, q, first: i, order: rows.size, seen: 0, graded: 0, points: 0, full: 0, empty: 0, max: questionMaxPoints(q),
            options: q.type === 'multiple_select' ? (q.options || []).map(() => 0) : null, other: 0, tf: { True: 0, False: 0 }, answers: new Map() };
          rows.set(key, st);
        }
        st.first = Math.min(st.first, i);
        st.seen++;
        const given = answers[`ans-${n}`];
        if (isEmptyAnswer(given)) st.empty++;
        else if (q.type === 'multiple_select') {
          if (otherAnswer(answers, n)) st.other++;
          else {
            const index = answers[`ans-${n}_metadata`]?.originalIndex;
            const at = index != null && q.options?.[index] != null ? index : (q.options || []).indexOf(String(given));
            if (at >= 0) st.options[at]++;
          }
        } else if (q.type === 'true_false') {
          const value = /^true$/i.test(given) ? 'True' : /^false$/i.test(given) ? 'False' : '';
          if (value) st.tf[value]++;
        } else if (q.type === 'short_answer' || q.type === 'numeric' || q.type === 'fill_blanks') {
          const text = (Array.isArray(given) ? given.map(v => String(v ?? '').trim() || '…').join(', ') : String(given)).trim().replace(/\s+/g, ' ');
          const same = q.type === 'numeric' ? String(readNumber(text) ?? text.toLowerCase()) : plainWords(text);
          const seen = st.answers.get(same) || { text, count: 0, right: autoCheck(q, answers, n) };
          seen.count++;
          st.answers.set(same, seen);
        }
        const mark = marks[`q-${n}`];
        const points = parseFloat(mark?.points);
        if (mark && mark.points !== '' && mark.points != null && Number.isFinite(points)) {
          st.graded++;
          st.points += points;
          if (st.max > 0 && points >= st.max) st.full++;
        }
      });
    }
    return [...rows.values()].sort((a, b) => a.first - b.first || a.order - b.order);
  }

  // What is worth a second look, if anything.
  function statsFlag(st) {
    const { q } = st;
    if (st.options && q.correct_answers?.length) {
      const correct = new Set(q.correct_answers.map(String));
      const right = st.options.reduce((sum, count, i) => sum + (correct.has(String(q.options[i])) ? count : 0), 0);
      let worst = -1;
      st.options.forEach((count, i) => { if (!correct.has(String(q.options[i])) && (worst < 0 || count > st.options[worst])) worst = i; });
      if (worst >= 0 && st.options[worst] >= 3 && st.options[worst] > right) return `More chose ${letterOf(worst)}) than the correct answer: check the key.`;
    }
    if (q.type === 'true_false' && typeof q.answer === 'boolean') {
      const right = st.tf[q.answer ? 'True' : 'False'], wrong = st.tf[q.answer ? 'False' : 'True'];
      if (wrong >= 3 && wrong > right) return `More chose ${q.answer ? 'False' : 'True'} than the correct answer: check the key.`;
    }
    if (canAutograde(q) && st.answers.size) {
      const top = [...st.answers.values()].sort((a, b) => b.count - a.count)[0];
      if (top.count >= 3 && top.right === false && top.count >= (st.seen - st.empty) * 0.3) return `“${top.text}” is the commonest answer, and the key does not accept it.`;
    }
    if (st.graded >= 5 && st.max > 0 && st.points / (st.graded * st.max) < 0.25) return 'Most lost the points here: check the question and its key.';
    return '';
  }

  const STATS_SORTS = {
    average: st => (st.graded && st.max > 0 ? st.points / (st.graded * st.max) : null),
    full: st => (st.graded ? st.full / st.graded : null),
    empty: st => st.empty,
  };
  function sortStats(key) {
    const first = { average: 1, full: 1, empty: -1 }[key];
    EX.statsSort = !first ? null : EX.statsSort?.key === key ? { key, dir: -EX.statsSort.dir } : { key, dir: first };
    const exam = examById(EX.examId);
    if (exam && EX.view === 'stats') renderStats(document.getElementById('section-body'), exam);
  }
  // The questions are filtered by their type, and by whether one is worth a second look.
  FILTERED.stats = headFilters({
    lists: () => [{ id: 'type', label: 'Type' }, { id: 'look', label: 'Worth a look', order: ['Worth a second look'], blank: 'The others' }],
    values: (id, st) => (id === 'type' ? QUESTION_TYPES[st.q.type]?.label || 'Question' : statsFlag(st) ? 'Worth a second look' : ''),
    rows: () => EX.statsRows || [],
    redraw: () => {
      const box = document.getElementById('stats-questions');
      if (box) box.innerHTML = questionRowsHtml();
    },
  });

  function renderStats(body, exam) {
    const base = parseFloat(exam.base) || 100;
    const anonymous = signInOf(exam) === 'anonymous';
    // Everyone, or the group chosen: its students (or exam codes) and their submissions.
    const group = chosenGroupLabel(exam);
    const inGroup = group ? groupRows(exam) : null;
    const expected = inGroup ? inGroup.filter(r => !r.offList).length : anonymous ? EX.data.codes.filter(c => takesCode(exam, c)).length : EX.data.students.filter(st => takesExam(exam, st)).length;
    const subs = inGroup ? inGroup.map(r => r.sub).filter(Boolean) : EX.submissions || [];
    const paper = paperExam(exam);
    const online = subs.filter(s => s.source !== 'manual');
    const grades = subs.filter(s => s.status === 'graded').map(s => gradeNumber(s.grades, base)).filter(g => g != null);
    const left = online.filter(s => s.status !== 'graded').length;
    const count = n => NUMBER.format(n);
    const figures = [
      !paper && ['Submitted', count(online.length), expected ? `of ${count(expected)}` : ''],
      ['Graded', count(grades.length), left ? `${count(left)} to grade` : paper && expected ? `of ${count(expected)}` : ''],
      ...(grades.length ? [
        ['Average', fmt(meanOf(grades)), `of ${fmt(base)}`],
        ['Median', fmt(medianOf(grades)), `of ${fmt(base)}`],
        ['Highest', fmt(Math.max(...grades)), ''],
        ['Lowest', fmt(Math.min(...grades)), ''],
      ] : []),
    ].filter(Boolean);
    const stats = paper ? [] : questionStats(exam, subs);
    stats.forEach((st, i) => { st.n = i + 1; }); // its number in the exam, however the list is sorted
    if (EX.statsOf !== exam.id) { EX.statsOf = exam.id; FILTERED.stats.clear(); }
    EX.statsRows = stats;
    const facts = [grades.length ? `${group ? `${group}: grades` : 'Grades'} out of ${fmt(base)}, from the ${count(grades.length)} graded` : `${group ? `${group}: no` : 'No'} grades yet`,
      !paper && online.length && `answers from ${online.length === 1 ? 'the one submission' : `all ${count(online.length)} submissions`}`].filter(Boolean);
    const filter = groupFilterHtml(exam, 'stats-group');
    body.innerHTML = `
      <div class="section-topbar" data-no-dirty>
        ${examNavHtml(exam, 'stats')}
        ${filter ? `<div class="add-bar">${filter}</div>` : ''}
      </div>
      ${subs.length ? `<div class="exam-sub-head"><div class="exam-sub-facts"><span>${x(facts.join(', '))}</span></div></div>` : ''}
      ${!subs.length ? `<div class="empty-content" data-no-dirty>${group ? `Nothing from ${x(group)} yet.` : paper ? 'No grades yet: the statistics fill in as you grade.' : 'No submissions yet: the statistics fill in as students submit.'}</div>` : `
      <div class="stats-page" data-no-dirty>
        <dl class="stats-figures">${figures.map(([label, value, sub]) => `<div class="stats-figure"><dt>${label}</dt><dd><strong>${value}</strong>${sub ? `<span>${x(sub)}</span>` : ''}</dd></div>`).join('')}</dl>
        ${grades.length ? histogramHtml(grades, base) : '<p class="form-hint stats-none">Nothing graded yet. What students answered is below.</p>'}
        ${stats.length ? similarPairsHtml(exam, subs, group || '') : ''}
        ${stats.length ? questionStatsHtml() : ''}
      </div>`}`;
  }

  // The grades in ten bands of the base (0–10, 10–20… out of 100): a column each, with how many
  // above it.
  function histogramHtml(grades, base) {
    const bands = Array(10).fill(0);
    grades.forEach(g => { bands[Math.min(9, Math.max(0, Math.floor(g / base * 10 + 1e-9)))]++; });
    const top = Math.max(...bands);
    const edge = i => fmt(i * base / 10);
    return `<section class="stats-block">
      <h4 class="stats-title">Grades</h4>
      <div class="stats-hist" role="list" aria-label="How many grades in each band, out of ${x(fmt(base))}">
        ${bands.map((n, i) => {
          const label = `${edge(i)} to ${edge(i + 1)}: ${count(n)} grade${n === 1 ? '' : 's'}`;
          return `<div class="stats-hist-col" role="listitem" style="--h:${top ? (n / top).toFixed(3) : 0}" title="${x(label)}" aria-label="${x(label)}">
            ${n ? `<span class="stats-hist-n">${count(n)}</span><span class="stats-hist-bar"></span>` : ''}</div>`;
        }).join('')}
      </div>
      <div class="stats-hist-axis" aria-hidden="true">${bands.map((n, i) => `<span>${edge(i)}</span>`).join('')}<span>${edge(10)}</span></div>
    </section>`;
    function count(n) { return NUMBER.format(n); }
  }

  function questionRowsHtml() {
    const stats = sortRows((EX.statsRows || []).filter(st => FILTERED.stats.test(st)), EX.statsSort, STATS_SORTS);
    const pooled = (EX.statsRows || []).some(st => st.q.pool);
    if (!stats.length) return `<tr><td colspan="4" class="table-message">${noMatchHtml('stats', 'No question matches the filters.')}</td></tr>`;
    return stats.map(st => {
      const { q } = st;
      const type = QUESTION_TYPES[q.type]?.label || 'Question';
      const text = paperText(q.prompt || '').replace(/\s+/g, ' ').trim() || (q.images?.length ? 'A figure' : '');
      const flag = statsFlag(st);
      const share = STATS_SORTS.average(st);
      const bar = (n, of, kind = '') => `<span class="stats-bar${kind}" aria-hidden="true"><span style="width:${of ? (n / of * 100).toFixed(1) : 0}%"></span></span>`;
      const line = (label, text, n, right, key = 'Correct', of = st.seen) => `<li class="${right ? 'is-right' : ''}">
          <span class="stats-opt-label">${label}</span><span class="stats-opt-text" title="${x(text)}">${x(text)}</span>
          ${bar(n, of)}<span class="stats-opt-n">${NUMBER.format(n)}</span>
          <span class="stats-opt-key">${right ? `<i class="fa-solid fa-check" aria-hidden="true"></i><span class="stats-opt-key-text">${key}</span>` : ''}</span></li>`;
      let detail = '';
      if (st.options) {
        const correct = new Set((q.correct_answers || []).map(String));
        detail = `<ol class="stats-options">${(q.options || []).map((o, i) => line(`${letterOf(i)})`, paperText(o).trim() || `Option ${letterOf(i)}`, st.options[i], correct.has(String(o)))).join('')}
          ${q.allow_other || st.other ? line(`${letterOf((q.options || []).length)})`, 'Other, written in', st.other, false) : ''}</ol>`;
      } else if (q.type === 'true_false') {
        detail = `<ol class="stats-options">${['True', 'False'].map(v => line('', v, st.tf[v], typeof q.answer === 'boolean' && String(q.answer) === v.toLowerCase())).join('')}</ol>`;
      } else if (st.answers.size) {
        const common = [...st.answers.values()].sort((a, b) => b.count - a.count).slice(0, 5);
        detail = `<p class="stats-common">Commonest answers${st.answers.size > 5 ? ` (of ${NUMBER.format(st.answers.size)} different)` : ''}</p>
          <ol class="stats-options is-answers">${common.map(a => line('', a.text, a.count, a.right === true, 'Accepted')).join('')}</ol>`;
      }
      const label = q.pool ? `<span class="stats-q-n">From the pool</span><span class="exam-chip"><i class="${POOL_ICON}" aria-hidden="true"></i>${x(moduleLabel(q.pool.module))}</span>`
        : `<span class="stats-q-n">${pooled ? 'Question' : `Question ${st.n}`}</span>`;
      return `<tr>
        <td class="stats-q">
          <div class="stats-q-head">${label}<span class="stats-q-type">${x(type)}</span>${q.pool ? `<span class="stats-q-type">drawn by ${NUMBER.format(st.seen)}</span>` : ''}</div>
          ${text ? `<div class="stats-q-text">${x(text)}</div>` : ''}
          ${flag ? `<p class="stats-flag"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${x(flag)}</span></p>` : ''}
          ${detail}
        </td>
        <td class="stats-avg" data-label="Average">${share == null ? '<span class="exam-muted">Not graded</span>'
          : `${bar(share, 1, ` is-${share >= 0.7 ? 'high' : share >= 0.4 ? 'mid' : 'low'}`)}<span class="stats-avg-n"><strong>${Math.round(share * 100)}%</strong><span class="exam-muted">${fmt(st.points / st.graded)} of ${fmt(st.max)}</span></span>`}</td>
        <td class="stats-num" data-label="Full points">${st.graded ? `${NUMBER.format(st.full)}<span class="exam-muted"> of ${NUMBER.format(st.graded)}</span>` : '<span class="exam-muted">–</span>'}</td>
        <td class="stats-num" data-label="No answer">${st.empty ? `${NUMBER.format(st.empty)}<span class="exam-muted"> of ${NUMBER.format(st.seen)}</span>` : '<span class="exam-muted">None</span>'}</td>
      </tr>`;
    }).join('');
  }

  function questionStatsHtml() {
    const sort = EX.statsSort;
    return `<section class="stats-block">
      <h4 class="stats-title">Questions</h4>
      <div class="data-table-container">
        <table class="data-table stats-table">
          <thead><tr>
            <th>${sortHeadHtml('data-stats-sort', '', 'Question', null, 'Back to the exam\'s order')}${filterHeadHtml('stats', 'question', 'type')}</th>
            <th${ariaSort(sort, 'average')}>${sortHeadHtml('data-stats-sort', 'average', 'Average', sort)}</th>
            <th${ariaSort(sort, 'full')}>${sortHeadHtml('data-stats-sort', 'full', 'Full points', sort)}</th>
            <th${ariaSort(sort, 'empty')}>${sortHeadHtml('data-stats-sort', 'empty', 'No answer', sort)}</th>
          </tr></thead>
          <tbody id="stats-questions">${questionRowsHtml()}</tbody>
        </table>
      </div>
    </section>`;
  }

  // ── Statistics: similar answers ──
  // Students who copy from each other, or from one source (a helper, an AI), give the same
  // answers, the wrong ones too. For each pair, over the questions both had and answered (those
  // with an answer key): how many they answered the same (both right, or the same wrong
  // answer), against how many two students with their grades would. Each student's level and
  // each question's difficulty come from the whole exam's right and wrong answers; the chance
  // that two wrong answers are the same one, from how the others' wrong answers spread on that
  // question: a mistake most make says little, one hardly anyone else made says a lot. A
  // pair's chance is how many such pairs a class this size would hold with nobody copying:
  // listed under PAIR_LISTED, marked strong under PAIR_STRONG. Nothing here is saved.
  const PAIR_MIN_SUBS = 5, PAIR_LISTED = 0.2, PAIR_STRONG = 0.01, PAIR_MAX = 30;
  const PAIR_CACHE = new WeakMap(); // the submissions as loaded → exam and group → its pairs

  // An answer as it compares: right; wrong, with which wrong answer (the option's place, or
  // the text's plain words) and how it reads; or empty. Null: nothing to compare with (no
  // key, graded by hand, never sent).
  function answerState(q, answers, n) {
    const right = autoCheck(q, answers, n);
    if (right == null) return null;
    if (right) return { right: true };
    const given = answers[`ans-${n}`];
    if (isEmptyAnswer(given)) return { empty: true };
    if (q.type === 'true_false') return { key: 'wrong', text: /^true$/i.test(given) ? 'True' : 'False' };
    if (q.type === 'multiple_select') {
      const index = answers[`ans-${n}_metadata`]?.originalIndex;
      const at = index != null && q.options?.[index] != null ? index : (q.options || []).indexOf(String(given));
      return at >= 0 ? { key: `o${at}`, text: `${letterOf(at)}) ${paperText(q.options[at]).trim()}` } : { key: `t:${normalAnswer(given)}`, text: String(given) };
    }
    if (q.type === 'fill_blanks') {
      const values = blankValues(given);
      return { key: values.map(v => normalAnswer(v).replace(/\s+/g, '')).join('|'), text: values.map(v => v.trim() || '…').join(', ') };
    }
    const text = String(given).trim().replace(/\s+/g, ' ');
    return { key: q.type === 'numeric' ? String(readNumber(text) ?? normalAnswer(text)) : plainWords(text), text };
  }

  // The pairs that stand out among subs, the least likely first; null when the exam has no
  // question with an answer key. Levels, difficulties and wrong answers are the whole exam's.
  function similarPairs(exam, subs, all = EX.submissions || []) {
    // Every question once (a pool question whoever drew it), and each submission's answers.
    const questions = [], placeOf = new Map(), rows = new Map();
    for (const sub of all) {
      if (sub.source === 'manual') continue;
      const row = [];
      subQuestions(exam, sub).forEach((q, i) => {
        if (!q || q.type === 'text_only') return;
        const state = answerState(q, sub.answers || {}, i + 1);
        if (!state) return;
        const key = sameQuestionKey(q, i);
        let j = placeOf.get(key);
        if (j == null) {
          const correct = new Set((q.correct_answers || []).map(String));
          placeOf.set(key, j = questions.length);
          questions.push({ key, q, counts: new Map(), wrong: 0, memo: new Map(), wrongOptions: (q.options || []).filter(o => !correct.has(String(o))).length });
        }
        row[j] = state;
        if (state.key != null) {
          questions[j].counts.set(state.key, (questions[j].counts.get(state.key) || 0) + 1);
          questions[j].wrong++;
        }
      });
      rows.set(sub.id, row);
    }
    if (!questions.length) return null;

    // A student's chance of getting a question right: 1 / (1 + e^(its difficulty − their
    // level)), fitted in rounds to who got what right (an empty answer is a wrong one).
    const chanceRight = (level, hard) => 1 / (1 + Math.exp(hard - level));
    const within = (v, limit) => Math.max(-limit, Math.min(limit, v));
    const levels = new Map([...rows.keys()].map(id => [id, 0]));
    let hard = questions.map(() => 0);
    for (let round = 0; round < 25; round++) {
      for (const [id, row] of rows) {
        const level = levels.get(id);
        let off = 0, weight = 0;
        row.forEach((state, j) => { const p = chanceRight(level, hard[j]); off += (state.right ? 1 : 0) - p; weight += p * (1 - p); });
        levels.set(id, within(level + within(off / Math.max(weight, 1e-6), 1), 4));
      }
      const off = hard.map(() => 0), weight = hard.map(() => 0);
      for (const [id, row] of rows) {
        const level = levels.get(id);
        row.forEach((state, j) => { const p = chanceRight(level, hard[j]); off[j] += (state.right ? 1 : 0) - p; weight[j] += p * (1 - p); });
      }
      hard = hard.map((v, j) => within(v - within(off[j] / Math.max(weight[j], 1e-6), 1), 4));
    }

    // The chance that two wrong answers to a question are the same one, from the others' (the
    // pair's own left out; each kind of wrong answer counted once more, so a few answers don't
    // settle it). Multiple choice has its wrong options; written answers at least four kinds;
    // True or False only the one.
    const sameWrongChance = (sp, a, b) => {
      if (sp.q.type === 'true_false') return 1;
      const memo = `${a ?? ''}\n${b ?? ''}`;
      let chance = sp.memo.get(memo);
      if (chance != null) return chance;
      let sum = 0, seen = 0, others = 0;
      for (const [answer, n] of sp.counts) {
        const left = n - (answer === a) - (answer === b);
        others += left;
        if (left > 0) { seen++; sum += (left + 1) ** 2; }
      }
      const kinds = Math.max(seen, sp.q.type === 'multiple_select' ? sp.wrongOptions : Math.max(4, seen + 1), 1);
      chance = Math.min(1, (sum + kinds - seen) / (others + kinds) ** 2);
      sp.memo.set(memo, chance);
      return chance;
    };
    // The chance of this many the same or more, each question with its own chance.
    const atLeast = (chances, same) => {
      let dist = [1];
      for (const m of chances) {
        const next = Array(dist.length + 1).fill(0);
        dist.forEach((p, k) => { next[k] += p * (1 - m); next[k + 1] += p * m; });
        dist = next;
      }
      return dist.slice(same).reduce((sum, p) => sum + p, 0);
    };

    const list = subs.filter(s => rows.has(s.id));
    const rights = list.map(s => hard.map(h => chanceRight(levels.get(s.id), h)));
    const pairsInClass = list.length * (list.length - 1) / 2;
    const found = [];
    for (let i = 0; i < list.length; i++) {
      const A = rows.get(list[i].id), pa = rights[i];
      for (let k = i + 1; k < list.length; k++) {
        const B = rows.get(list[k].id), pb = rights[k];
        const chances = [], both = [];
        let same = 0, sameWrong = 0, mean = 0, spread = 0;
        for (let j = 0; j < questions.length; j++) {
          const a = A[j], b = B[j];
          if (!a || !b || a.empty || b.empty) continue;
          const m = pa[j] * pb[j] + (1 - pa[j]) * (1 - pb[j]) * sameWrongChance(questions[j], a.key, b.key);
          chances.push(m);
          mean += m;
          spread += m * (1 - m);
          if (a.right || b.right) { if (a.right && b.right) same++; continue; }
          both.push({ j, a, b, same: a.key === b.key });
          if (a.key === b.key) { same++; sameWrong++; }
        }
        // Most pairs are nowhere near: the exact chance only for those well above the mean.
        if (!chances.length || same - 0.5 - mean < 1.5 * Math.sqrt(spread)) continue;
        const chance = atLeast(chances, same) * pairsInClass;
        if (chance >= PAIR_LISTED) continue;
        // With each shared mistake: how many of the others who got it wrong made it too.
        both.forEach(w => {
          const sp = questions[w.j];
          w.key = sp.key;
          w.q = sp.q;
          w.others = sp.wrong - 2;
          w.alike = w.same ? sp.counts.get(w.a.key) - 2 : 0;
        });
        found.push({ a: list[i], b: list[k], answered: chances.length, same, sameWrong, both, expected: mean, chance });
      }
    }
    return found.sort((p, q) => p.chance - q.chance).slice(0, PAIR_MAX);
  }

  // "1 in 400": how seldom chance alone gives such a pair in a class this size.
  function oneIn(chance) {
    const n = 1 / Math.max(chance, 1e-12);
    if (n >= 1e6) return 'under 1 in a million';
    const step = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
    return `1 in ${NUMBER.format(Math.round(n / step) * step)}`;
  }
  const onceIn = chance => oneIn(chance).replace(/^(under )?1 in /, (m, under) => (under ? 'less than once in ' : 'once in '));
  const pairLine = p => `The same answer to ${p.same} of the ${p.answered} question${p.answered === 1 ? '' : 's'} both answered${p.sameWrong ? `, ${p.sameWrong} of them the same wrong answer` : ''}. Two students with their grades would agree on about ${Math.round(p.expected)}.`;

  // group: the group shown ('' for everyone), which the pairs are kept by until the
  // submissions are loaded again.
  function similarPairsHtml(exam, subs, group = '') {
    EX.statsPairs = [];
    const all = EX.submissions || [];
    if (subs.filter(s => s.source !== 'manual').length < PAIR_MIN_SUBS) return '';
    if (!PAIR_CACHE.has(all)) PAIR_CACHE.set(all, new Map());
    const kept = PAIR_CACHE.get(all), key = `${exam.id}|${group}`;
    if (!kept.has(key)) kept.set(key, similarPairs(exam, subs, all));
    const pairs = kept.get(key);
    if (!pairs) return '';
    EX.statsPairs = pairs;
    return `<section class="stats-block">
      <h4 class="stats-title">Similar answers</h4>
      ${!pairs.length ? '<p class="form-hint stats-none">No two students\' answers agree more than their grades explain.</p>' : `
      <p class="form-hint stats-none">Pairs whose answers agree far more than their grades explain. A reason to look closer, not proof.</p>
      <ul class="stats-pairs">${pairs.map((p, i) => `<li class="stats-pair">
          <div class="stats-pair-text"><div class="stats-pair-who"><strong>${x(subName(p.a))}</strong> and <strong>${x(subName(p.b))}</strong></div>
            <div class="stats-pair-what">${x(pairLine(p))}</div></div>
          <span class="badge ${p.chance < PAIR_STRONG ? 'exam-badge-late' : 'exam-badge-submitted'}" title="By chance alone, ${x(onceIn(p.chance))} exams with a class this size">${x(oneIn(p.chance))} by chance</span>
          <button type="button" class="btn-sm btn-secondary" data-stats-pair="${i}" title="Each question both got wrong"><i class="fa-solid fa-list-check" aria-hidden="true"></i>Details</button>
        </li>`).join('')}</ul>`}
    </section>`;
  }

  // A pair's questions: the shared mistakes first, each with how many others made it.
  function showPair(exam, p) {
    if (!exam || !p) return;
    const pooled = hasPool(exam.questions);
    const numbers = new Map();
    if (!pooled) {
      let number = 0;
      (exam.questions || []).forEach((q, i) => { if (q && q.type !== 'text_only') numbers.set(sameQuestionKey(q, i), ++number); });
    }
    const [nameA, nameB] = [subName(p.a), subName(p.b)];
    const base = parseFloat(exam.base) || 100;
    const rows = [...p.both].sort((v, w) => w.same - v.same || (numbers.get(v.key) || 0) - (numbers.get(w.key) || 0)).map(w => {
      const text = paperText(w.q.prompt || '').replace(/\s+/g, ' ').trim() || (w.q.images?.length ? 'A figure' : '');
      const label = numbers.has(w.key) ? `Question ${numbers.get(w.key)}` : w.q.pool ? 'From the pool' : 'Question';
      return `<tr${w.same ? '' : ' class="exam-muted"'}>
        <td${numbers.has(w.key) ? ` data-v="${numbers.get(w.key)}"` : ''}><strong>${x(label)}</strong>${text ? `<div class="stats-q-text">${x(text)}</div>` : ''}</td>
        <td data-f="${w.same ? 'The same' : 'Different answers'}">${w.same ? x(w.a.text) : `${x(nameA)}: ${x(w.a.text)}<br>${x(nameB)}: ${x(w.b.text)}`}</td>
        <td data-v="${w.same ? (w.others ? w.alike / w.others : 0) : ''}">${w.same ? (w.others ? `${NUMBER.format(w.alike)} of ${NUMBER.format(w.others)}` : 'Nobody else got it wrong') : 'Different answers'}</td></tr>`;
    }).join('');
    const facts = [[nameA, p.a], [nameB, p.b]].map(([name, sub]) => `<dt>${x(name)}</dt><dd>${x([sub.status === 'graded' ? gradeOnBase(sub.grades, base) : 'Not graded yet',
      sub.submitted_at && `submitted at ${formatTime(sub.submitted_at)}`, networkLine(sub)].filter(Boolean).join(', '))}</dd>`).join('');
    showInfo(`Similar Answers: ${nameA} and ${nameB}`, `
      <p>${x(pairLine(p))} By chance alone, a class this size has such a pair ${x(onceIn(p.chance))} exams.</p>
      ${rows ? `<div class="data-table-container exam-net-table"><table class="data-table">
        ${ownHeadsHtml(['Both got wrong', { label: 'Their answer', filter: true }, 'Others with the same'], p.both.length)}
        <tbody>${rows}</tbody></table></div>` : '<p class="exam-muted">No question that both got wrong.</p>'}
      <dl>${facts}</dl>
      <p class="form-hint exam-net-note">Students who study together share mistakes too. Compare where they sat and when they submitted.</p>`);
  }


  // ── Grading dialog ──
  // A question's maximum points: text-only items are worth nothing, unpointed ones 1.
  function questionMaxPoints(q) {
    if (q.type === 'text_only') return 0;
    const points = parseFloat(q.points);
    return Number.isNaN(points) || points < 0 ? 1 : points;
  }
  const totalPoints = questions => questions.reduce((sum, q) => sum + questionMaxPoints(q), 0);

  function gradeOnBase(grades, base) {
    const total = parseFloat(grades?.totalScore), max = parseFloat(grades?.maxScore), scale = parseFloat(base) || 100;
    if (!Number.isFinite(total)) return 'Not graded';
    return Number.isFinite(max) && max > 0 ? `${fmt(total / max * scale)} / ${fmt(scale)}` : `${fmt(total)} / ${fmt(scale)}`;
  }

  let _grading = null; // { exam, sub, snapshot }

  // The page's points and comments, to tell whether anything was entered since it opened (the
  // sliders only repeat the points).
  const gradingSnapshot = () => JSON.stringify([...document.querySelectorAll('#exam-grade-body input:not([type=range]), #exam-grade-body textarea')].map(el => el.value));
  const gradingChanged = () => _grading?.snapshot != null && gradingSnapshot() !== _grading.snapshot;
  const onGradingPage = () => !!document.getElementById('grading-page');

  // ── The grading page ──
  // Grading takes the page, as Settings does: the course's header and tabs give way to the
  // student's answers, with the arrow at the top left going back to the grades list. Its bar
  // keeps the total and Save in view. The questions come one under another, as the student had
  // them: each with its points in its head (a slider, or the number typed), then the answer, the
  // correct one when there is one (and whether they match), and a comment.
  let _gradingFrom = 'exams'; // where Back goes: the exam's grades list, or the Students tab
  function openGrading(exam, sub) {
    const questions = subQuestions(exam, sub);
    _grading = { exam, sub, questions };
    _navSlides = false; // the filters' pressed part is in place at once, and slides from then on
    EX.view = 'grading';
    S.section = 'exams'; // Ctrl+S saves the grades
    const answers = sub.answers || {};
    const list = sortedSubmissions(exam);
    const at = list.findIndex(s => s.id === sub.id);
    const prev = list[at - 1], next = list[at + 1];
    let number = 0;
    const chips = [];
    const base = parseFloat(exam.base) || 100;
    const paper = !questions.length;
    // Autograde: above the previous and next question, else (no questions to step through) in the bar.
    const autoBtn = `<button class="btn-sm btn-secondary" type="button" id="grading-auto" ${questions.some(canAutograde) ? '' : 'hidden'}
      title="Grades the questions that have an answer key"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i>Autograde</button>`;
    const items = paper ? `<section class="gq" id="grading-q-total" data-q="total" data-max="${base}" data-status="ungraded">
        <div class="gq-head">${GQ_RING}<h4 class="gq-title">Grade</h4>${gradeScoreHtml('total', base, 'Grade')}</div>
        <p class="form-hint">This exam is held on paper: the grade on its base of ${fmt(base)}.</p></section>`
    : questions.map((q, i) => {
      const n = i + 1;
      if (q.type === 'text_only') return `<section class="gq gq-text" id="grading-q-${n}"><div class="text-content">${promptHtml(q.prompt)}</div>${gradingFiguresHtml(q, n)}</section>`;
      number++;
      chips.push(`<button type="button" class="gq-jump" data-jump="${n}" data-status="ungraded" title="Question ${number}">${number}</button>`);
      const max = questionMaxPoints(q);
      const key = answerKey(q);
      const given = answers[`ans-${n}`];
      const empty = answerIsEmpty(q, sub, n);
      const match = empty ? null : autoCheck(q, answers, n);
      const long = ['long_answer', 'code', 'attachment'].includes(q.type);
      // The answer beside the correct one; only whether they match is in red or green, never
      // the answer itself (a student's True or False is just a word here).
      // Blanks: how many match, when not all do.
      const blanksRight = q.type === 'fill_blanks' && match === false
        ? blankAnswersOf(q).filter((accepted, b) => blankRight(accepted, blankValues(given)[b])).length : 0;
      const matchNote = match == null ? (q.type === 'multiple_select' && otherAnswer(answers, n) ? '<span class="gq-match">Written in under Other: grade it by hand</span>' : '')
        : `<span class="gq-match is-${match ? 'yes' : 'no'}"><i class="fa-solid ${match ? 'fa-check' : 'fa-xmark'}" aria-hidden="true"></i>${match ? 'Matches the correct answer'
          : q.type === 'fill_blanks' ? `${blanksRight} of ${blankAnswersOf(q).length} blanks match` : 'Does not match the correct answer'}</span>`;
      return `<section class="gq" id="grading-q-${n}" data-q="${n}" data-max="${max}" data-status="ungraded" data-verdict="ungraded" data-empty="${empty ? 1 : 0}" data-manual="${canAutograde(q) ? 0 : 1}" data-type="${x(q.type || '')}">
        <div class="gq-head">
          ${GQ_RING}
          <h4 class="gq-title">Question ${number}</h4>
          ${QUESTION_TYPES[q.type] ? `<span class="gq-type"><i class="${QUESTION_TYPES[q.type].icon}" aria-hidden="true"></i>${x(QUESTION_TYPES[q.type].label)}</span>` : ''}
          ${q.pool ? `<span class="gq-from" title="Drawn from the course's question pool"><i class="${POOL_ICON}" aria-hidden="true"></i>${x(moduleLabel(q.pool.module))}</span>` : ''}
          ${gradeScoreHtml(n, max, `Points for question ${number}`)}
        </div>
        <div class="question-prompt gq-prompt">${promptHtml(q.prompt)}</div>
        ${gradingFiguresHtml(q, n)}
        <div class="gq-compare${key && !long ? '' : ' is-single'}">
          <div class="gq-box gq-answer${match == null ? '' : match ? ' is-yes' : ' is-no'}${empty ? ' is-empty' : ''}">
            <span class="gq-box-label">Answer</span>
            <div class="student-answer">${studentAnswerHtml(given, q.type, sub, n, q)}${q.type === 'numeric' && q.unit && !empty ? ` <span class="exam-muted">${x(q.unit)}</span>` : ''}</div>
            ${matchNote}
          </div>
          ${key ? `<div class="gq-box gq-key"><span class="gq-box-label">${key.label}</span><div class="correct-answer">${q.type === 'true_false' ? `<span class="answer-tf">${key.html}</span>` : key.html}</div></div>` : ''}
        </div>
        <dl class="gq-rows">
          ${q.explanation ? `<dt>Notes</dt><dd class="exam-muted">${xh(q.explanation)}</dd>` : ''}
          <dt><label for="comment-q-${n}">Comment</label></dt>
          <dd><textarea id="comment-q-${n}" rows="1"></textarea></dd>
        </dl>
      </section>`;
    }).join('');
    const meta = [
      ...(sub.exam_code ? [] : [['Student ID No.', x(shownNo(sub.student_no))], ['Email', x(sub.student_email)]]),
      sub.source === 'manual' ? ['Submitted', 'No submission: a grade entered by hand']
        : ['Submitted', `${x(formatWhen(sub.submitted_at))}${sub.late ? ' <span class="badge exam-badge-late">Late</span>' : ''}${sub.auto_submitted ? ' <span class="badge exam-badge-auto" title="Submitted automatically at the deadline">Auto</span>' : ''}${sub.source === 'imported' ? ' <span class="badge exam-badge-note">From file</span>' : ''}`],
      ['Left the page', (left => (left.count ? `${left.count === 1 ? 'Once' : `${left.count} times`}, ${x(formatSeconds(left.seconds))} in total` : ''))(leavesOf(sub.activity, sub.review))],
      ['Network', x(networkLine(sub))],
    ].filter(([, value]) => value);
    // Kept in view at the top: a chip for each question in its status's colour, to go to it,
    // and the other submissions, without saving (it asks first).
    const step = (s, icon, label, keys) => `<button type="button" class="btn-sm btn-secondary grading-step" ${s ? `data-nav="${x(s.id)}" title="${x(`${subName(s)} (${keys})`)}"` : 'disabled'} aria-label="${label}">${icon}</button>`;
    const header = COURSE_HEADERS.get(JSON.stringify([EX.course, EX.isArchive])) || {};
    const main = document.getElementById('main-area');
    lockHeight(main);
    // The page's head: back to the list, who is graded (with the exam and course under the name),
    // and the others one by one.
    main.innerHTML = `
      <section id="grading-page" class="grading-page" aria-labelledby="grading-title">
        <header class="grading-head">
          <button type="button" class="btn-sm btn-secondary grading-back" id="grading-back"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>${_gradingFrom === 'students' ? 'Students' : 'Grades'}</button>
          <div class="grading-who"><h2 id="grading-title">${x(subName(sub))}</h2>
            <div class="grading-of">${[examTitle(exam), header.code || EX.course, chosenGroupLabel(exam)].filter(Boolean).map(t => `<span>${x(t)}</span>`).join('')}</div></div>
          ${list.length > 1 ? `<div class="grading-steps">${step(prev, '<i class="fa-solid fa-chevron-left"></i>', 'Previous', 'Alt+←')}
            ${at >= 0 ? `<label class="grading-place" title="Grade another student"><span class="sr-only">Grade another</span>
              <select id="grading-pick" data-no-dirty>${list.map((s, i) => `<option value="${x(s.id)}" label="${i + 1} of ${list.length}"${s.id === sub.id ? ' selected' : ''} title="${x(s.status === 'graded' ? 'Graded' : s.source === 'manual' ? 'No submission' : 'To grade')}">${i + 1}. ${x(subName(s))}</option>`).join('')}</select></label>` : ''}
            ${step(next, '<i class="fa-solid fa-chevron-right"></i>', 'Next', 'Alt+→')}</div>` : ''}
        </header>
        <div class="section-topbar grading-topbar" data-no-dirty>
          <span class="exam-topbar-note grading-bar-who" title="${x(subName(sub))}"><strong>${x(subName(sub))}</strong></span>
          ${paper ? `<span class="exam-topbar-note grading-total" aria-live="polite"><span id="grading-total" hidden></span>Grade <strong id="grading-base">0</strong> / ${fmt(exam.base)}</span>`
            : `<span class="exam-topbar-note grading-total" aria-live="polite"><span><strong id="grading-total">0</strong> of ${fmt(totalPoints(questions))} points</span>
              <span class="grading-grade"${Math.abs(totalPoints(questions) - base) < 1e-9 ? ' hidden' : ''}>Grade <strong id="grading-base">0</strong> / ${fmt(exam.base)}</span></span>`}
          <span class="grading-actions">
          ${chips.length ? '' : autoBtn}
          ${rowMenuHtml([
            { label: 'Open PDF', icon: 'fa-solid fa-up-right-from-square', attrs: 'id="grading-open"', title: 'This graded exam, in a new tab' },
            { label: 'Download PDF', icon: 'fa-solid fa-file-arrow-down', attrs: 'id="grading-download"', title: 'This graded exam, for your records' },
            { separator: true },
            { label: 'Clear grading', icon: 'fa-solid fa-eraser', attrs: 'id="grading-clear"', danger: true, disabled: !sub.grades, title: 'Every point, comment and the feedback' },
          ], { label: 'More actions' })}
          <button class="btn-sm btn-green" type="button" id="grading-save"><i class="fa-solid fa-floppy-disk"></i> Save</button>
          ${next ? `<button class="btn-sm" type="button" id="grading-save-next" title="Save, then grade ${x(subName(next))} (Ctrl+Enter)">Save and next <i class="fa-solid fa-chevron-right"></i></button>` : ''}
          </span>
          ${chips.length ? `<div class="grading-nav">
            <div class="gq-filters" role="group" aria-label="Show">${GRADE_FILTERS.map(f =>
              `<button type="button" class="gq-filter" data-gq-filter="${f.id}" aria-pressed="false" title="${x(f.title)}">${x(f.label)} <span class="gq-filter-count"></span></button>`).join('')}</div>
            <nav class="gq-index" aria-label="Questions">${chips.join('')}</nav>
            <span class="gq-steps">
              ${autoBtn}
              <button type="button" class="btn-sm btn-secondary" data-gq-step="-1" title="The previous one to check (Alt+↑)"><i class="fa-solid fa-arrow-up" aria-hidden="true"></i>Previous</button>
              <button type="button" class="btn-sm btn-secondary" data-gq-step="1" title="Next to check (Alt+↓)"><i class="fa-solid fa-arrow-down" aria-hidden="true"></i>Next</button>
            </span>
          </div>` : ''}
        </div>
        <div class="grading-body" id="exam-grade-body">
          <dl class="grading-meta">${meta.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
          <div class="grading-questions">${items || '<p class="builder-empty">This exam has no questions.</p>'}</div>
          <p class="gq-none" id="gq-none" hidden></p>
          <section class="gq gq-feedback"><label class="gq-title" for="grading-feedback">Feedback to the student</label>
            <textarea id="grading-feedback" rows="3"></textarea></section>
        </div>
      </section>`;
    const page = document.getElementById('grading-page');
    // Saved grades
    const g = sub.grades || {};
    document.getElementById('grading-feedback').value = g.feedback || '';
    if (paper && Number.isFinite(parseFloat(g.totalScore))) {
      const total = parseFloat(g.totalScore), available = parseFloat(g.maxScore) || base;
      document.getElementById('points-q-total').value = Math.round(total / available * base * 100) / 100;
      setGradeStatus('total', statusOfPoints(document.getElementById('points-q-total').value, base));
    }
    for (const [qId, qGrade] of Object.entries(g.questionGrades || {})) {
      const n = parseInt(qId.slice(2), 10);
      const points = document.getElementById(`points-q-${n}`);
      if (!points) continue;
      if (qGrade.points !== '' && qGrade.points != null) points.value = qGrade.points;
      document.getElementById(`comment-q-${n}`).value = qGrade.comment || '';
      setGradeStatus(n, points.value === '' ? 'ungraded' : qGrade.status || statusOfPoints(points.value, questionMaxPoints(questions[n - 1])));
    }
    page.onclick = onGradingClick;
    // Another submission, chosen from the list in the head (asks first about unsaved points).
    const pick = document.getElementById('grading-pick');
    if (pick) pick.onchange = () => { const id = pick.value; pick.value = sub.id; gradeAnother(id); };
    // Points typed, or slid: each follows the other. Points given by hand are no estimate.
    page.oninput = e => {
      const slid = e.target.matches('[data-grade-range]');
      if (!slid && !e.target.matches('[data-grade-points]')) return;
      const item = e.target.closest('[data-q]');
      const max = parseFloat(item.dataset.max);
      const input = item.querySelector('[data-grade-points]');
      if (slid) input.value = plainPoints(slidPoints(parseFloat(e.target.value), max));
      const problem = pointsProblem(input.value, max);
      input.classList.toggle('field-error', !!problem);
      item.classList.remove('is-estimate');
      setGradeStatus(item.dataset.q, problem ? 'ungraded' : statusOfPoints(input.value, max));
      updateGradingTotal();
    };
    // The slider's keys: ← → (and ↑ ↓) from one quarter of the points to the next, with Shift
    // in its small steps; Home and End none and all. Alt with them still goes to another question.
    page.onkeydown = e => {
      if (!e.target.matches('[data-grade-range]') || e.altKey || e.ctrlKey || e.metaKey) return;
      const dir = { ArrowRight: 1, ArrowUp: 1, PageUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: -1 }[e.key];
      const max = parseFloat(e.target.max);
      if (!dir && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      // Straight into the points (not through the slider, whose pull to the quarters would undo
      // a small step beside one).
      const input = e.target.closest('[data-q]').querySelector('[data-grade-points]');
      const now = Math.min(max, Math.max(0, parseFloat(input.value) || 0));
      let to;
      if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = max;
      else if (e.shiftKey) to = Math.min(max, Math.max(0, now + dir * pointsGrain(max)));
      else {
        const marks = SNAP_MARKS.map(f => f * max);
        to = dir > 0 ? marks.find(m => m > now + 1e-9) ?? max : [...marks].reverse().find(m => m < now - 1e-9) ?? 0;
      }
      input.value = plainPoints(to);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    document.getElementById('grading-auto').onclick = () => {
      const n = autogradeAll();
      const skipped = questions.filter((q, i) => canAutograde(q) && answers[`ans-${i + 1}`] === UNCONFIRMED).length;
      const left = skipped ? `${skipped} not confirmed in time ${skipped === 1 ? 'is' : 'are'} left for you` : '';
      toast(n ? `Autograded ${n} question${n === 1 ? '' : 's'}${left ? `; ${left}` : '; check the rest by hand'}`
        : left ? `Nothing autograded: ${left}` : 'Nothing left to autograde: the others are graded by hand or already have points', n ? 'ok' : '');
    };
    document.getElementById('grading-clear').onclick = () => clearGrading(exam, sub);
    document.getElementById('grading-open').onclick = () => downloadReport(exam, sub, true);
    document.getElementById('grading-download').onclick = () => downloadReport(exam, sub);
    document.getElementById('grading-save').onclick = () => saveGrades();
    if (next) document.getElementById('grading-save-next').onclick = () => saveGrades(next.id);
    document.getElementById('grading-back').onclick = () => leaveGradingPage();
    updateGradingTotal();
    _grading.snapshot = gradingSnapshot();
    // The filter chosen for the last student stays on (To check, from one to the next).
    applyGradeFilter();
    // On a phone the filters swipe, faded at the side with more.
    window.RowLayout?.fade(page.querySelector('.gq-filters'));
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => { main.style.minHeight = ''; markCurrentQuestion(); _navSlides = true; });
    // Figures still on their way (a pool exam's come after the list): in place once here.
    if (page.querySelector('.grading-figure-note')) {
      loadImages(exam, [sub]).then(() => {
        if (_grading?.sub !== sub || !page.isConnected) return;
        page.querySelectorAll('[data-figures]').forEach(holder => {
          if (holder.querySelector('.grading-figure-note')) holder.innerHTML = figureTagsHtml(questions[holder.dataset.figures - 1], false);
        });
      });
    }
  }

  // A question's figures on the grading page, at a size to read (a click opens one in full);
  // one not loaded yet says so.
  const figureTagsHtml = (q, loading) => imageIdsOf([q]).map((id, i) => {
    const src = imageSrc(id);
    return src ? `<img src="${x(src)}" alt="Figure ${i + 1}" title="Open at full size">`
      : `<span class="grading-figure-note">${loading ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Loading the figure'
        : '<i class="fa-regular fa-image" aria-hidden="true"></i>Figure not found'}</span>`;
  }).join('');
  const gradingFiguresHtml = (q, n) => (imageIdsOf([q]).length
    ? `<div class="qp-images grading-images" data-figures="${n}">${figureTagsHtml(q, true)}</div>` : '');

  // ── Finding the questions to grade ──
  // The bar's second line: what to show (every question, those to check: graded by
  // hand, or not right; without an answer; incorrect, of any type; not graded), a number for each question in its state's
  // colour (the one on screen outlined), and the previous and next question to check. A question
  // graded while a filter is on stays in view, faded, until the filter is chosen again.
  const GRADE_FILTERS = [
    { id: 'all', label: 'All', title: 'Every question' },
    { id: 'check', label: 'To check', title: 'Graded by hand, not graded yet, or typed answers marked wrong' },
    { id: 'empty', label: 'No answer', title: 'Left blank' },
    { id: 'incorrect', label: 'Incorrect', title: 'Answered and graded incorrect, any type' },
    { id: 'ungraded', label: 'Not graded', title: 'No points yet: to grade by hand' },
  ];
  const TYPED_ANSWERS = ['short_answer', 'numeric', 'fill_blanks'];
  const gradeItems = () =>[...document.querySelectorAll('#exam-grade-body .gq[data-q]:not([data-q="total"])')];
  function inGradeFilter(item, filter) {
    const status = item.dataset.status, empty = item.dataset.empty === '1';
    // To check: those graded by hand, those still without points, and typed answers (short,
    // numeric, blanks) autograding found wrong or partly right: a near miss may deserve points.
    // A wrong choice (multiple choice, true or false) is just wrong.
    if (filter === 'check') return item.dataset.manual === '1' || status === 'ungraded'
      || (TYPED_ANSWERS.includes(item.dataset.type) && status !== 'correct' && !empty);
    if (filter === 'empty') return empty;
    if (filter === 'incorrect') return status === 'incorrect' && !empty; // blanks: No answer
    if (filter === 'all') return true;
    return status === filter;
  }

  // The counts, the pressed filter, the numbers' colours and which are left out. One row of
  // filters (All, To check, No answer, Incorrect), a switch whose pressed part slides, that
  // stays put from one student to the next; Not graded shows only when it has questions (or is
  // chosen).
  let _navSlides = false;
  function refreshGradeNav() {
    const nav = document.querySelector('#grading-page .grading-nav');
    if (!nav) return;
    const items = gradeItems(), filter = EX.gradeFilter || 'all';
    nav.querySelectorAll('[data-gq-filter]').forEach(btn => {
      const id = btn.dataset.gqFilter, count = items.filter(i => inGradeFilter(i, id)).length;
      btn.querySelector('.gq-filter-count').textContent = NUMBER.format(count);
      btn.setAttribute('aria-pressed', String(id === filter));
      btn.hidden = id === 'ungraded' && !count && id !== filter;
    });
    items.forEach(item => {
      const chip = nav.querySelector(`[data-jump="${item.dataset.q}"]`);
      if (chip) chip.classList.toggle('is-out', item.hidden || !inGradeFilter(item, filter));
      item.classList.toggle('is-settled', !item.hidden && !inGradeFilter(item, filter));
    });
    // The pressed part takes the chosen filter's place and width (their counts differ).
    const group = nav.querySelector('.gq-filters'), pressed = group?.querySelector('[aria-pressed="true"]:not([hidden])');
    if (!pressed?.offsetWidth) return group?.classList.remove('has-thumb');
    group.classList.toggle('is-sliding', _navSlides && group.classList.contains('has-thumb'));
    group.style.setProperty('--thumb-x', `${pressed.offsetLeft}px`);
    group.style.setProperty('--thumb-w', `${pressed.offsetWidth}px`);
    group.classList.add('has-thumb');
  }

  // Shows only the questions in the chosen filter (information between them only with All).
  function applyGradeFilter(filter = EX.gradeFilter || 'all') {
    EX.gradeFilter = filter;
    const items = gradeItems();
    if (!items.length) return;
    items.forEach(item => { item.hidden = !inGradeFilter(item, filter); });
    document.querySelectorAll('#exam-grade-body .gq-text').forEach(text => { text.hidden = filter !== 'all'; });
    const shown = items.filter(i => !i.hidden).length;
    const none = document.getElementById('gq-none');
    none.hidden = shown > 0;
    none.innerHTML = shown ? '' : `<i class="fa-solid fa-circle-check" aria-hidden="true"></i>${filter === 'check' ? 'Nothing to check: the rest was autograded.' : 'No question here.'}
      <button type="button" class="exam-link-btn" data-gq-filter="all">Show all</button>`;
    refreshGradeNav();
  }

  // Scrolls question n to just under the floating bar, and puts the cursor in its points.
  function showQuestion(item, focus = true) {
    if (!item) return;
    if (item.hidden) item.hidden = false;
    const bar = document.querySelector('#grading-page .grading-topbar');
    const inset = parseFloat(getComputedStyle(bar).top) || 0;
    const top = item.getBoundingClientRect().top + window.scrollY - inset - bar.offsetHeight - 10;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    if (focus) item.querySelector('[data-grade-points]')?.focus({ preventScroll: true });
    markCurrentQuestion(item);
  }

  // The previous or next question to check (in the chosen filter; with All, those not right),
  // from the one at the top of the screen; round to the first (or last) at the end.
  function stepQuestion(dir) {
    const filter = (EX.gradeFilter || 'all') === 'all' ? 'check' : EX.gradeFilter;
    const list = gradeItems().filter(i => !i.hidden && inGradeFilter(i, filter));
    if (!list.length) return toast(filter === 'check' ? 'Nothing to check: the rest was autograded' : 'No question in this filter');
    // From the question last gone to while it is still on screen (near the end of the page it
    // can't reach the top), else from the one at the top.
    const box = _stepped?.isConnected && !_stepped.hidden && _stepped.getBoundingClientRect();
    const current = box && box.top < window.innerHeight && box.bottom > 0 ? _stepped : currentQuestion();
    const order = gradeItems();
    const at = current ? order.indexOf(current) : -1;
    const target = dir > 0 ? list.find(i => order.indexOf(i) > at) || list[0]
      : [...list].reverse().find(i => order.indexOf(i) < at) || list[list.length - 1];
    _stepped = target;
    showQuestion(target);
  }
  let _stepped = null;

  // The question at the top of the screen, under the bar.
  function currentQuestion() {
    const bar = document.querySelector('#grading-page .grading-topbar');
    if (!bar) return null;
    const line = bar.getBoundingClientRect().bottom + 24;
    const shown = gradeItems().filter(i => !i.hidden);
    return [...shown].reverse().find(i => i.getBoundingClientRect().top <= line) || null;
  }
  // The question just gone to stays the current one while all of it is on screen (near the end
  // of the page it can't reach the top).
  function shownQuestion() {
    const bar = document.querySelector('#grading-page .grading-topbar');
    const box = _stepped?.isConnected && !_stepped.hidden && bar && _stepped.getBoundingClientRect();
    return box && box.top >= bar.getBoundingClientRect().bottom - 4 && box.bottom <= window.innerHeight ? _stepped : currentQuestion();
  }
  function markCurrentQuestion(item = shownQuestion()) {
    document.querySelectorAll('#grading-page :is(.gq-jump, .gq).is-current').forEach(c => c.classList.remove('is-current'));
    if (item) document.querySelector(`#grading-page [data-jump="${item.dataset.q}"]`)?.classList.add('is-current');
    item?.classList.add('is-current');
  }
  let _spyFrame = 0;
  window.addEventListener('scroll', () => {
    if (_spyFrame || !onGradingPage()) return;
    _spyFrame = requestAnimationFrame(() => { _spyFrame = 0; markCurrentQuestion(); });
  }, { passive: true });

  // Clear: no points, comments or feedback (asked first), saved at once.
  async function clearGrading(exam, sub) {
    if (!(await confirmDialog(`Clear the grading of ${subName(sub)}? Every point, comment and the feedback is removed.`,
      { title: 'Clear Grading', okLabel: 'Clear', danger: true, okIcon: 'fa-eraser' }))) return;
    try {
      await rpc('exam_save_grades', { p_submission_id: sub.id, p_grades: null, p_status: 'submitted' });
      toast('Grading cleared', 'ok');
      await refreshAfterChange(exam.id);
      openGrading(examById(exam.id) || exam, EX.submissions.find(s => s.id === sub.id) || { ...sub, grades: null, status: 'submitted' });
    } catch (error) {
      toast(error.message, 'err');
    }
  }

  // This submission as a graded exam (PDF), from its saved grades: saved first when changed.
  // view: opened in a new tab rather than downloaded.
  async function downloadReport(exam, sub, view = false) {
    const name = `${fileTitle(examTitle(exam))} - ${whoFile(sub)}`;
    const make = () => gradedPaperPdf(examById(exam.id) || exam, [EX.submissions.find(s => s.id === sub.id) || sub]);
    if (gradingChanged()) {
      if (!(await confirmDialog('Save the points and comments first? The report shows the saved grading.',
        { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk' }))) return;
      // The tab opens on the click that saves, while it counts; the PDF follows the save.
      if (view) {
        const saved = saveGrades(null, { leave: false });
        // Not saved: saveGrades said why; the tab closes.
        try { await openPdf(async () => { if (!(await saved)) throw Object.assign(new Error('not saved'), { quiet: true }); return make(); }, name); }
        catch (error) { if (!error.quiet) toast('Opening failed: ' + error.message, 'err'); }
        return;
      }
      if (!(await saveGrades(null, { leave: false }))) return;
    }
    try {
      if (view) await openPdf(make, name);
      else (await make()).save(`${name}.pdf`);
    } catch (error) {
      toast(`${view ? 'Opening' : 'Download'} failed: ${error.message}`, 'err');
    }
  }

  // Leaving the page (Back, another course, another tab of the editor, Settings) with points or
  // comments not saved: Save (then go), Discard, or stay. True when it can go.
  async function confirmLeaveGrading() {
    if (!_grading || !gradingChanged()) return true;
    const choice = await confirmDialog('The points and comments you entered are not saved yet.',
      { title: 'Unsaved Changes', okLabel: 'Save', okIcon: 'fa-floppy-disk', altLabel: 'Discard' });
    if (choice === true) return saveGrades(null, { leave: false });
    return choice === 'alt';
  }

  // Back to the grades list (or the Students tab it was opened from), as Settings goes back to
  // its course; the list shows the student just graded, highlighted.
  async function leaveGradingPage(confirmed = false) {
    if (!confirmed && !(await confirmLeaveGrading())) return;
    const sub = _grading?.sub;
    _grading = null;
    if (_gradingFrom === 'students') {
      _gradingFrom = 'exams';
      EX.view = 'list';
      S.section = 'students';
      _studentFocus = EX.data.students.find(s => studentKey(s) === sub?.student_no)?.id || null;
    } else {
      EX.view = 'submissions';
      S.section = 'exams';
      EX.focusRow = sub?.id || null;
    }
    lockHeight(document.getElementById('main-area'));
    renderCourseShell(EX.course, EX.isArchive);
  }

  // Alt+← and Alt+→: the previous and next submission; Alt+↑ and Alt+↓ (or Enter in a
  // question's points): the previous and next question to check; Ctrl+Enter: Save and next (or Save).
  document.addEventListener('keydown', e => {
    if (!onGradingPage() || document.querySelector('.modal-overlay.open')) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const btn = document.querySelectorAll('.grading-steps .grading-step')[e.key === 'ArrowLeft' ? 0 : 1];
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && gradeItems().length) {
      e.preventDefault();
      stepQuestion(e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.target.matches?.('[data-grade-points], [data-grade-range]') && !e.target.closest('[data-q="total"]')) {
      e.preventDefault();
      _stepped = e.target.closest('[data-q]');
      stepQuestion(1);
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      (document.getElementById('grading-save-next') || document.getElementById('grading-save'))?.click();
    }
  });

  // The Students tab's grade: that student's submission, on the grading page; Back returns there.
  async function openGradingFromBook(examId, studentId) {
    const exam = examById(examId), student = EX.data.students.find(s => s.id === studentId);
    if (!exam || !student) return;
    try {
      const [subs, attempts] = await Promise.all([rpc('exam_submissions', { p_exam_id: examId }),
        rpc('exam_attempts', { p_exam_id: examId }).catch(() => []), loadImages(exam)]);
      Object.assign(EX, { submissions: subs, attempts: attempts || [], examId, subFilter: 'all', subQuery: '', subSort: null });
      FILTERED.roster.clear();
      _rosterSel.clear();
    } catch (error) {
      return toast(error.message, 'err');
    }
    const sub = EX.submissions.find(s => !s.exam_code && s.student_no === studentKey(student));
    if (!sub) return toast(`${student.full_name || 'This student'} has no submission for ${examTitle(exam)} yet`);
    _gradingFrom = 'students';
    openGrading(exam, sub);
  }

  // From the Students tab, an exam column's head: that exam's grades on the Exams tab.
  async function openExamGrades(examId) {
    if (!examById(examId)) return;
    EX.view = 'submissions';
    EX.examId = examId;
    await selectSection('exams', document.querySelector('.section-tab[data-sec="exams"]'));
  }

  // Until Nov 2026 students confirmed each answer, and the exam page sent this instead of one
  // not confirmed (submissions from then still have it). A file is uploaded as soon as it is
  // chosen, though, so such a file is still there to see. Now every answer given is sent.
  const UNCONFIRMED = '[NOT CONFIRMED]';
  const UNCONFIRMED_TEXT = 'Not sent: not confirmed';

  function studentAnswerHtml(answer, type, sub, n, q = null) {
    if (type === 'attachment') return fileAnswerHtml(answer, sub, n);
    if (answer === UNCONFIRMED) return `<em class="answer-none">${UNCONFIRMED_TEXT}</em>`;
    if (answer == null || answer === '' || isEmptyAnswer(answer)) return '<em class="answer-none">No answer</em>';
    // The line with what the student wrote in each blank, those that match the key underlined
    // green or red (the values themselves stay plain).
    if (type === 'fill_blanks' && q?.template) {
      const values = blankValues(answer), keys = blankAnswersOf(q);
      return `<div class="qb-text">${formatQuestionText.blanks(q.template, i => {
        const mark = keys[i]?.length && values[i]?.trim() ? (blankRight(keys[i], values[i]) ? ' is-yes' : ' is-no') : '';
        return `<span class="qb-box${mark}${values[i]?.trim() ? '' : ' is-empty'}">${x(values[i] || '') || '&nbsp;'}</span>`;
      })}</div>`;
    }
    if (Array.isArray(answer)) return x(answer.join(', '));
    const text = String(answer);
    if (type === 'multiple_select' && sub && otherAnswer(sub.answers, n)) return `<span class="answer-other">Other</span>${xh(text)}`;
    if (type === 'multiple_select') return formatQuestionText.inline(text);
    if (type === 'true_false' && /^(true|false)$/i.test(text)) return `<span class="answer-tf is-${text.toLowerCase()}">${x(text)}</span>`;
    if (type === 'code') return `<div class="code-container"><button type="button" class="copy-btn" data-copy>Copy</button><pre class="code-snippet">${xh(text)}</pre></div>`;
    if (type === 'long_answer') return `<div class="text-container"><button type="button" class="copy-btn" data-copy>Copy</button><div class="long-answer-content">${xh(text)}</div></div>`;
    return xh(text);
  }

  // An uploaded file, to download: the one the student confirmed, or the last one they
  // uploaded when time ran out first (said under it, for you to decide whether it counts).
  function fileAnswerHtml(answer, sub, n) {
    const file = sub ? answerFile(sub, n) : null;
    if (file) {
      return `<div class="answer-file"><i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i>
        <span class="answer-file-name">${x(file.name)} <span class="exam-muted">${x(formatBytes(file.size))}</span></span>
        <button type="button" class="btn-sm btn-secondary" data-file-download="${x(file.path)}" data-file-name="${x(file.name)}">Download</button></div>
        ${answer === UNCONFIRMED ? '<p class="answer-file-note">Uploaded, but not confirmed.</p>'
          : answer == null || answer === '' ? '<p class="answer-file-note">Uploaded, then removed by the student: not given as the answer.</p>' : ''}`;
    }
    if (answer?.name) return `<em>${x(answer.name)}</em><em class="answer-none">: the file has been deleted</em>`;
    if (typeof answer === 'string' && answer.startsWith('FILE_UPLOADED:')) return `<em class="answer-none">File (name only):</em> ${x(answer.slice(14))}`;
    return answer === UNCONFIRMED ? `<em class="answer-none">${UNCONFIRMED_TEXT}, and no file uploaded</em>` : '<em class="answer-none">No file uploaded</em>';
  }

  // ── A question's points: a slider and the number, each following the other ──
  // The slider moves freely, in steps fine enough for the question (half points from 10), and
  // snaps to none, a quarter, half, three quarters and all of the points near them. Typed points
  // can be anything in between.
  const SNAP_MARKS = [0, 0.25, 0.5, 0.75, 1];
  const pointsGrain = max => (max >= 10 ? 0.5 : max >= 2 ? 0.25 : 0.05);
  function slidPoints(raw, max) {
    if (!(max > 0)) return 0;
    const value = Math.min(max, Math.max(0, Number.isFinite(raw) ? raw : 0));
    const mark = SNAP_MARKS.map(f => f * max).find(m => Math.abs(m - value) <= max * 0.04);
    if (mark != null) return mark;
    const grain = pointsGrain(max);
    return Math.min(max, Math.round(value / grain) * grain);
  }
  // Points as an input's value: plain digits, no float dust (0.15000000000000002).
  const plainPoints = points => String(Math.round(points * 1000) / 1000);

  // A share of the points as a colour, from red at none through orange at half to green at all,
  // every shade between: 48 of 50 is nearly green.
  function shareTone(share) {
    const s = Math.min(1, Math.max(0, share));
    return s <= 0.5 ? `color-mix(in oklch, var(--gq-red), var(--gq-amber) ${Math.round(s * 200)}%)`
      : `color-mix(in oklch, var(--gq-amber), var(--gq-green) ${Math.round((s - 0.5) * 200)}%)`;
  }

  // The head's ring (the share of the points, ✓ at all, ✗ at none, ? before any) and its right
  // side: the slider, with a dot at each quarter, and the points.
  const GQ_RING = '<span class="gq-ring" aria-hidden="true"><i class="fa-solid fa-question"></i></span>';
  const gradeScoreHtml = (n, max, label) => `<div class="gq-score">
      <span class="gq-estimate" title="Autograde's estimate from the model answer: check it">Estimate</span>
      <span class="gq-slide"><input type="range" class="gq-range" id="range-q-${n}" min="0" max="${max}" step="any" value="0" data-grade-range aria-label="${x(label)}" aria-valuetext="Not graded">
        <span class="gq-ticks" aria-hidden="true">${'<i></i>'.repeat(SNAP_MARKS.length)}</span></span>
      <label class="gq-points"><span class="sr-only">${x(label)}</span>
        <input type="number" id="points-q-${n}" min="0" max="${max}" step="${pointsGrain(max)}" inputmode="decimal" data-grade-points><span>/ ${fmt(max)}</span></label>
    </div>`;

  // A question's state (correct, partial, incorrect or not graded) picks the filters it is in.
  // Its colour follows its share of the points (grey before any): the ring, the head, the
  // slider and its number in the bar.
  const STATUS_LABELS = { correct: 'Correct', incorrect: 'Incorrect', partial: 'Partly correct', ungraded: 'Not graded' };
  function setGradeStatus(n, status) {
    const item = document.getElementById(`grading-q-${n}`);
    if (!item) return;
    const was = item.dataset.status;
    item.dataset.status = STATUS_LABELS[status] ? status : 'ungraded';
    const max = parseFloat(item.dataset.max);
    const points = parseFloat(document.getElementById(`points-q-${n}`)?.value);
    const graded = item.dataset.status !== 'ungraded' && Number.isFinite(points);
    const share = !graded ? 0 : max > 0 ? Math.min(1, Math.max(0, points / max)) : 1;
    if (graded) {
      item.style.setProperty('--gq-tone', shareTone(share));
      item.style.setProperty('--gq-share', share);
    } else {
      item.style.removeProperty('--gq-tone');
      item.style.removeProperty('--gq-share');
    }
    const range = document.getElementById(`range-q-${n}`);
    if (range) {
      range.value = graded ? Math.min(max, Math.max(0, points)) : 0;
      range.setAttribute('aria-valuetext', graded ? `${fmt(points)} of ${fmt(max)} points` : 'Not graded');
    }
    const icon = !graded ? 'fa-question' : share >= 1 ? 'fa-check' : share <= 0 ? 'fa-xmark' : '';
    const ring = item.querySelector('.gq-ring');
    if (ring && ring.dataset.icon !== icon) {
      ring.dataset.icon = icon;
      ring.innerHTML = icon ? `<i class="fa-solid ${icon}"></i>` : '';
    }
    const chip = document.querySelector(`#grading-page [data-jump="${n}"]`);
    if (chip) {
      chip.dataset.status = item.dataset.status;
      if (graded) chip.style.setProperty('--gq-tone', shareTone(share));
      else chip.style.removeProperty('--gq-tone');
      chip.title = `${item.querySelector('.gq-title').textContent}: ${graded ? `${fmt(points)} of ${fmt(max)}` : 'not graded'}${item.dataset.empty === '1' ? ', no answer' : ''}`;
    }
    // The filters and their counts go by the state alone.
    if (was !== item.dataset.status) refreshGradeNav();
  }

  // Whether question n was left without an answer (a file question: nor a file uploaded).
  function answerIsEmpty(q, sub, n) {
    const given = sub.answers?.[`ans-${n}`];
    const blank = given == null || given === UNCONFIRMED || (typeof given === 'string' && !given.trim()) || isEmptyAnswer(given);
    return q.type === 'attachment' ? blank && !answerFile(sub, n) : blank;
  }

  // What is wrong with points typed for a question, if anything.
  function pointsProblem(raw, max) {
    if (String(raw ?? '').trim() === '') return '';
    const points = parseFloat(raw);
    if (!Number.isFinite(points)) return 'the points are not a number';
    if (points < 0) return 'the points are 0 or more';
    return points > max ? `the points are ${fmt(max)} at most` : '';
  }

  // Previous and Next: another submission on the same page, once unsaved points are saved or
  // let go.
  async function gradeAnother(id) {
    const sub = EX.submissions.find(s => s.id === id);
    if (!sub || !_grading) return;
    if (!(await confirmLeaveGrading())) return;
    openGrading(examById(_grading.exam.id) || _grading.exam, EX.submissions.find(s => s.id === id) || sub);
  }

  // From the points alone: none yet, none, all, or some.
  function statusOfPoints(raw, max) {
    if (String(raw ?? '').trim() === '') return 'ungraded';
    const points = parseFloat(raw);
    return points <= 0 && max > 0 ? 'incorrect' : points >= max ? 'correct' : 'partial';
  }

  async function onGradingClick(e) {
    const download = e.target.closest('[data-file-download]');
    if (download) return downloadUpload(download);
    const image = e.target.closest('.grading-images img');
    if (image) return openImage(image.src);
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const text = copy.parentElement.querySelector('.code-snippet, .long-answer-content').textContent;
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); } catch { }
      return;
    }
    const jump = e.target.closest('[data-jump]');
    if (jump) { _stepped = document.getElementById(`grading-q-${jump.dataset.jump}`); return showQuestion(_stepped); }
    const filter = e.target.closest('[data-gq-filter]');
    if (filter) { applyGradeFilter(filter.dataset.gqFilter); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const step = e.target.closest('[data-gq-step]');
    if (step) return stepQuestion(Number(step.dataset.gqStep));
    const nav = e.target.closest('[data-nav]');
    if (nav) return gradeAnother(nav.dataset.nav);
  }

  // Questions that have a right answer (or a model answer) to compare with. Files and code are
  // graded by hand.
  function canAutograde(q) {
    return (q?.type === 'multiple_select' && q.correct_answers?.length > 0) || (q?.type === 'true_false' && typeof q.answer === 'boolean') ||
      (q?.type === 'short_answer' && q.accepted_answers?.length > 0) || (q?.type === 'numeric' && q.answer != null) ||
      (q?.type === 'long_answer' && typeof q.answer === 'string' && !!q.answer.trim()) ||
      // Fill in the blanks: every blank has an answer to compare with (an empty one is graded by hand).
      (q?.type === 'fill_blanks' && blankAnswersOf(q).length > 0 && blankAnswersOf(q).every(a => a.length));
  }

  // A blank: one of its answers, ignoring capitals and spaces; a number compared as a number.
  const blankNumber = text => (/^[-+−]?(\d+([.,]\d+)?|[.,]\d+)$/.test(text) ? num(text.replace('−', '-')) : null);
  function blankRight(accepted, given) {
    const answer = normalAnswer(given).replace(/\s+/g, '');
    if (!answer) return false;
    return (accepted || []).some(a => {
      const key = normalAnswer(a).replace(/\s+/g, '');
      if (key === answer) return true;
      const k = blankNumber(key), g = blankNumber(answer);
      return k != null && g != null && Math.abs(k - g) <= 1e-9 * Math.max(1, Math.abs(k));
    });
  }
  // A fill-in-the-blanks answer: one value a blank (older or odd ones: none).
  const blankValues = given => (Array.isArray(given) ? given.map(v => String(v ?? '')) : []);

  // The right answer, for the grader.
  function answerKey(q) {
    if (q.type === 'multiple_select' && q.correct_answers?.length) return { label: 'Correct answer', html: q.correct_answers.map(a => formatQuestionText.inline(a)).join('<br>') };
    if (q.type === 'true_false' && typeof q.answer === 'boolean') return { label: 'Correct answer', html: q.answer ? 'True' : 'False' };
    if (q.type === 'short_answer' && q.accepted_answers?.length) return { label: 'Accepted answers', html: q.accepted_answers.map(x).join('<br>') };
    if (q.type === 'numeric' && q.answer != null) return { label: 'Correct answer', html: x(`${exact(q.answer)}${q.tolerance ? ` ± ${exact(q.tolerance)}` : ''}${q.unit ? ` ${q.unit}` : ''}`) };
    if (q.type === 'long_answer' && typeof q.answer === 'string' && q.answer.trim()) return { label: 'Model answer', html: formatQuestionText(q.answer) };
    if (q.type === 'fill_blanks' && q.template) {
      const answers = blankAnswersOf(q);
      return { label: 'Correct answer', html: `<div class="qb-text">${formatQuestionText.blanks(q.template, i => `<span class="qb-box is-key${answers[i]?.length ? '' : ' is-open'}" title="${x(answers[i]?.length ? answers[i].join(' or ') : 'Graded by hand')}">${x(answers[i]?.[0] || '?')}</span>`)}</div>` };
    }
    return null;
  }

  const normalAnswer = text => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

  // A multiple-choice answer the student wrote themselves, under Other.
  const otherAnswer = (answers, n) => !!answers?.[`ans-${n}_metadata`]?.other;

  // Multiple choice: right when the chosen option is a correct one (its original position, when
  // recorded, survives the per-student shuffle). Short answer: one of the accepted answers,
  // ignoring capitals and spaces. Numeric: within the tolerance (a unit or comma is fine).
  // Whether question n's answer is right, or null when there is nothing to compare with. An
  // answer not confirmed in time is left for the grader: it was never sent.
  function autoCheck(q, answers, n) {
    const given = answers[`ans-${n}`];
    if (!canAutograde(q) || given === UNCONFIRMED) return null;
    if (q.type === 'multiple_select') {
      if (otherAnswer(answers, n)) return null; // their own answer: graded by hand
      const index = answers[`ans-${n}_metadata`]?.originalIndex;
      const chosen = index != null && q.options?.[index] != null ? q.options[index] : given;
      return q.correct_answers.includes(String(chosen ?? ''));
    }
    if (q.type === 'true_false') return String(given ?? '').toLowerCase() === String(q.answer);
    if (q.type === 'short_answer') return shortAnswerCheck(q, given).right;
    if (q.type === 'long_answer') return null; // not right or wrong: points by how much it covers
    if (q.type === 'fill_blanks') {
      const values = blankValues(given);
      return blankAnswersOf(q).every((accepted, i) => blankRight(accepted, values[i]));
    }
    const value = readNumber(given);
    return value != null && Math.abs(value - q.answer) <= (q.tolerance || 0) + 1e-9 * Math.max(1, Math.abs(q.answer));
  }

  // Short answers: an accepted answer, ignoring capitals, spaces, accents and punctuation; a
  // number compared as a number; a slip of one letter (two in long answers) still counts, with a
  // comment saying so.
  const plainWords = text => normalAnswer(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s.,:/-]/gu, ' ').replace(/[.,:;]+$/, '').replace(/\s+/g, ' ').trim();
  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 3;
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }
  function shortAnswerCheck(q, given) {
    const answer = plainWords(given);
    if (!answer) return { right: false };
    for (const accepted of q.accepted_answers || []) {
      const key = plainWords(accepted);
      if (key === answer) return { right: true };
      if (/^-?[\d.,]+$/.test(key) && /^-?[\d.,]+$/.test(answer)) {
        if (num(key) != null && num(key) === num(answer)) return { right: true };
        continue;
      }
      const slip = key.length >= 12 ? 2 : key.length >= 5 ? 1 : 0;
      if (slip && editDistance(key, answer) <= slip) return { right: true, comment: `Accepted: close to "${accepted}".` };
    }
    return { right: false };
  }

  // Paragraphs with a model answer: points by how many of its key words the answer has (most:
  // full points, few: none, in half points between), and the model answer as the comment. An
  // estimate: the page marks it for you to check.
  const STOP_WORDS = new Set(('a an the and or but if of to in on at by for with from as is are was were be been being it its this that these those '
    + 'there their they them he she his her we our you your not no so than then which who whom what when where why how can could would should '
    + 'may might must do does did have has had will shall also into onto over under about between because while each such more most less very').split(' '));
  const stemOf = word => (word.length > 4 ? word.replace(/(ingly|edly|ing|ed|es|ly|s|e)$/, '') : word);
  const keyWordsOf = text => [...new Set(plainWords(text).split(/[\s,.:/-]+/).filter(w => w.length > 2 && !STOP_WORDS.has(w)).map(stemOf))];
  function modelAnswerPoints(q, given) {
    const keys = keyWordsOf(q.answer);
    if (!keys.length) return null;
    const words = new Set(keyWordsOf(given));
    const covered = keys.filter(k => words.has(k)).length / keys.length;
    const share = Math.min(1, Math.max(0, (covered - 0.15) / 0.6));
    return Math.round(share * questionMaxPoints(q) * 2) / 2;
  }

  // Question n's autograde: its points, status and comment, or null when it is graded by hand
  // (no answer key) or its answer was not confirmed in time (never sent).
  function autoGrade(q, answers, n) {
    const given = answers[`ans-${n}`];
    if (!canAutograde(q) || given === UNCONFIRMED) return null;
    if (q.type === 'multiple_select' && otherAnswer(answers, n)) return null; // written in under Other
    const max = questionMaxPoints(q);
    if (q.type === 'long_answer') {
      const points = given == null || !String(given).trim() ? 0 : modelAnswerPoints(q, given);
      if (points == null) return null;
      return { points, status: statusOfPoints(points, max), comment: `Model answer: ${q.answer}`, estimate: true };
    }
    // Each blank its share of the points.
    if (q.type === 'fill_blanks') {
      const keys = blankAnswersOf(q), values = blankValues(given);
      const right = keys.filter((accepted, i) => blankRight(accepted, values[i])).length;
      const points = Math.round(max * right / keys.length * 100) / 100;
      return { points, status: statusOfPoints(points, max), comment: right && right < keys.length ? `${right} of ${keys.length} blanks right.` : '' };
    }
    const check = q.type === 'short_answer' ? shortAnswerCheck(q, given) : { right: autoCheck(q, answers, n) };
    return { points: check.right ? max : 0, status: check.right ? 'correct' : 'incorrect', comment: check.comment || '' };
  }

  // The grading page's Autograde: only questions with no points yet; points you gave stay.
  function autogradeAll() {
    let count = 0;
    _grading.questions.forEach((q, i) => {
      const n = i + 1;
      const input = document.getElementById(`points-q-${n}`);
      if (!input || input.value.trim() !== '') return;
      const result = autoGrade(q, _grading.sub.answers || {}, n);
      if (!result) return;
      input.value = result.points;
      input.classList.remove('field-error');
      setGradeStatus(n, result.status);
      const comment = document.getElementById(`comment-q-${n}`);
      if (comment && !comment.value.trim() && result.comment) comment.value = result.comment;
      document.getElementById(`grading-q-${n}`)?.classList.toggle('is-estimate', !!result.estimate);
      count++;
    });
    updateGradingTotal();
    return count;
  }

  // The same for a whole submission (the grades list's Autograde): its new grades, or null when
  // nothing more could be graded.
  function autogradeSubmission(exam, sub) {
    const questions = subQuestions(exam, sub);
    const old = sub.grades?.questionGrades || {};
    const questionGrades = {};
    let changed = 0;
    questions.forEach((q, i) => {
      const n = i + 1, key = `q-${n}`;
      if (q.type === 'text_only') { questionGrades[key] = { points: '', status: 'confirmed', comment: '' }; return; }
      let grade = old[key] ? { ...old[key] } : { points: '', status: 'ungraded', comment: '' };
      if (grade.points === '' || grade.points == null) {
        const result = autoGrade(q, sub.answers || {}, n);
        if (result) {
          grade = { points: result.points, status: result.status, comment: grade.comment || result.comment || '' };
          changed++;
        }
      }
      questionGrades[key] = grade;
    });
    return changed ? { changed, ...retotalled(exam, sub, questionGrades) } : null;
  }

  // A submission's grades with these question grades: the total, and graded once every question
  // has points.
  function retotalled(exam, sub, questionGrades) {
    const questions = subQuestions(exam, sub);
    let total = 0, complete = questions.length > 0;
    questions.forEach((q, i) => {
      if (q.type === 'text_only') return;
      const points = questionGrades[`q-${i + 1}`]?.points;
      if (points === '' || points == null) complete = false;
      else total += parseFloat(points) || 0;
    });
    const max = totalPoints(questions);
    return {
      status: complete ? 'graded' : 'submitted',
      grades: { ...(sub.grades || {}), totalScore: total.toFixed(1), maxScore: max, percentage: `${(max > 0 ? total / max * 100 : 0).toFixed(1)}%`,
        gradedAt: new Date().toISOString(), gradedBy: S.access?.email || '', questionGrades },
    };
  }

  // ── An answer key changed after students submitted ──
  // A submission keeps a copy of each pool question it drew, answer key included, so a key
  // fixed in the pool later does not reach it; and points already given stay, whatever the key
  // says now. Regrading gives the copies the new key (exam_update_answer_keys), and points that
  // are what the old key gave become what the new one gives. Points given by hand stay.
  const KEY_FIELDS = ['correct_answers', 'accepted_answers', 'answer', 'tolerance', 'explanation'];
  const canonical = v => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object' ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : JSON.stringify(v ?? null));
  const withoutFields = (q, fields) => Object.fromEntries(Object.entries(q).filter(([k]) => !fields.includes(k)));
  // What answers are compared with, and what students saw (a fixed key, or a changed question):
  // empty fields count as none, so a question saved again as it was is the same one.
  const gradingKeyOf = q => canonical([q.correct_answers, q.accepted_answers, q.answer, q.tolerance]);
  const SEEN_FIELDS = ['type', 'prompt', 'options', 'option_images', 'images', 'template', 'content', 'language', 'unit', 'allow_other'];
  const seenValue = v => (typeof v === 'string' ? v.trim() || null : Array.isArray(v) ? (v.some(e => e != null && e !== '') ? v.map(seenValue) : null)
    : v === false ? null : v ?? null);
  const seenOf = q => canonical(SEEN_FIELDS.map(f => seenValue(q?.[f])));
  const withKey = (q, key) => ({ ...withoutFields(q, KEY_FIELDS), ...key });

  // A copy's new key, from the question as it is now. Options whose text changed since: the
  // right ones by their place, so the copy's own options still match.
  function freshKey(copy, fresh) {
    const key = Object.fromEntries(KEY_FIELDS.filter(f => fresh[f] != null).map(f => [f, fresh[f]]));
    if (copy.type === 'multiple_select' && Array.isArray(key.correct_answers) && Array.isArray(copy.options) && Array.isArray(fresh.options)
        && copy.options.length === fresh.options.length && key.correct_answers.some(a => !copy.options.includes(a))) {
      key.correct_answers = key.correct_answers.map(a => (fresh.options.includes(a) ? copy.options[fresh.options.indexOf(a)] : a));
    }
    return key;
  }

  // Pool questions whose answer key changed since students got them: each with the submissions
  // that still have the old key ("uses": the submission, the question's place in it, the copy,
  // the copy with the new key, and whether the question itself changed too).
  function staleKeys(exam, subs = EX.submissions) {
    if (!EX.pool || !hasPool(exam?.questions)) return [];
    const pool = new Map(EX.pool.questions.filter(q => q?.id).map(q => [q.id, q]));
    const found = new Map();
    for (const sub of subs) {
      if (sub.source === 'manual' || !Array.isArray(sub.questions)) continue;
      sub.questions.forEach((q, i) => {
        const fresh = q?.pool && pool.get(q.pool.id);
        if (!fresh || fresh.type !== q.type) return;
        const key = freshKey(q, fresh), newQ = withKey(q, key);
        if (gradingKeyOf(q) === gradingKeyOf(newQ)) return;
        if (!found.has(fresh.id)) found.set(fresh.id, { id: fresh.id, question: fresh, uses: [] });
        found.get(fresh.id).uses.push({ sub, n: i + 1, oldQ: q, newQ, item: q.pool.item, poolId: fresh.id, key, edited: seenOf(q) !== seenOf(fresh) });
      });
    }
    return [...found.values()];
  }

  // ── Questions fixed in the pool after the exam, in the graded exams ──
  // A paper keeps copies of the pool questions it drew, as the student had them; grading goes
  // by those. When questions were fixed in the pool later (a wrong figure, a typo), the graded
  // exams (PDF) can show them as they are now, the choice made on the Grades page, per exam, in
  // this browser. Each student's own question is found by its pool id, so nobody is shown
  // another; it takes the pool's text and figures, its options when they still line up one to
  // one (the answer and the key follow them by place), and a blank line's text when it has as
  // many blanks. The answer key, the points and the answers stay the copy's. Nothing is saved.
  const SHOWN_FIELDS = ['prompt', 'images', 'unit', 'content', 'language', 'allowed_types'];
  const blankCount = template => (String(template || '').match(/\[\[\]\]/g) || []).length;
  const printFixedKey = exam => `exam_print_fixed:${exam?.id}`;
  function printFixed(exam) {
    try { return localStorage.getItem(printFixedKey(exam)) === '1'; } catch { return false; }
  }
  function setPrintFixed(exam, on) {
    try { if (on) localStorage.setItem(printFixedKey(exam), '1'); else localStorage.removeItem(printFixedKey(exam)); } catch { }
  }

  // Where each of the copy's options is among the pool's now (an option kept, or one edited in
  // its place), or null when they don't line up one to one (added, removed or reordered).
  function optionPlaces(old, now) {
    if (!Array.isArray(old) || !Array.isArray(now) || !old.length || old.length !== now.length) return null;
    const exact = old.map(o => now.indexOf(o));
    const taken = new Set(exact.filter(i => i >= 0));
    const places = exact.map((i, k) => (i >= 0 ? i : taken.has(k) ? -1 : k));
    return places.includes(-1) || new Set(places).size !== places.length ? null : places;
  }

  // The copy as the pool has it now ({ q, places }), or null when it shows the same.
  function fixedCopy(copy, fresh) {
    if (!copy?.pool || !fresh || fresh.type !== copy.type || copy.type === 'text_only') return null;
    const q = { ...copy };
    for (const f of SHOWN_FIELDS) { if (fresh[f] == null) delete q[f]; else q[f] = fresh[f]; }
    const places = copy.type === 'multiple_select' ? optionPlaces(copy.options, fresh.options) : null;
    if (places) {
      q.options = [...fresh.options];
      if (Array.isArray(fresh.option_images)) q.option_images = fresh.option_images; else delete q.option_images;
      q.correct_answers = (copy.correct_answers || []).map(a => { const at = copy.options.indexOf(a); return at >= 0 ? fresh.options[places[at]] : a; });
    }
    if (copy.type === 'fill_blanks' && fresh.template && blankCount(fresh.template) === blankCount(copy.template)) q.template = fresh.template;
    return printedOf(q) === printedOf(copy) ? null : { q, places };
  }

  // What a question prints as, to tell whether the pool changed it: the text, the figures and
  // what its type shows besides, spacing aside (runs of spaces and line ends in text; a code or
  // an answer's starting text keeps its lines, less the spaces at their ends), empty as none. A
  // pool saved again without a change, or tidied by the editor, is the same question.
  const PRINTED_FIELDS = {
    multiple_select: ['options', 'option_images', 'allow_other'], fill_blanks: ['template'],
    numeric: ['unit'], long_answer: ['content'], code: ['content', 'language'],
  };
  const printedValue = (v, lines = false) => (typeof v === 'string'
    ? (lines ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '') : v.replace(/\s+/g, ' ').trim()) || null
    : Array.isArray(v) ? (v.some(e => e != null && e !== '') ? v.map(e => printedValue(e, lines)) : null)
    : v === false ? null : v ?? null);
  const printedOf = q => canonical([q?.type, ...['prompt', 'images', ...(PRINTED_FIELDS[q?.type] || [])]
    .map(f => printedValue(q?.[f], f === 'content'))]);

  const poolById = () => new Map((EX.pool?.questions || []).filter(q => q?.id).map(q => [q.id, q]));

  // The submission with its pool questions as fixed since (its own copies left as they are).
  function fixedSub(exam, sub, pool = poolById()) {
    if (!hasPool(exam?.questions) || !Array.isArray(sub?.questions) || sub.source === 'manual') return sub;
    let answers = sub.answers || {}, any = false;
    const questions = sub.questions.map((copy, i) => {
      const fix = fixedCopy(copy, copy?.pool && pool.get(copy.pool.id));
      if (!fix) return copy;
      any = true;
      // The choice made, by its place, among the options as they read now.
      const key = `ans-${i + 1}`, given = answers[key], meta = answers[`${key}_metadata`];
      if (fix.places && typeof given === 'string' && !otherAnswer(answers, i + 1)) {
        const at = meta?.originalIndex != null && copy.options[meta.originalIndex] === given ? meta.originalIndex : copy.options.indexOf(given);
        if (at >= 0) answers = { ...answers, [key]: fix.q.options[fix.places[at]], ...(meta ? { [`${key}_metadata`]: { ...meta, originalIndex: fix.places[at] } } : {}) };
      }
      return fix.q;
    });
    return any ? { ...sub, questions, answers } : sub;
  }

  // The pool questions some paper of the exam has in an earlier version, by pool id (kept per
  // list of submissions: the Grades page draws its notes again on every filter).
  const _fixedIds = new WeakMap();
  function fixedPoolIds(exam, given = EX.submissions || []) {
    if (!EX.pool || !hasPool(exam?.questions)) return new Set();
    let subs = given;
    const kept = _fixedIds.get(given);
    if (kept && kept.pool === EX.pool && kept.at === EX.pool.updated_at && kept.exam === exam.id) return kept.ids;
    const pool = poolById(), ids = new Set();
    // The pool last saved before the exam began: every paper has its questions as they are.
    const savedAt = Date.parse(EX.pool.updated_at);
    const began = Math.min(...[exam.starts_at, ...sittingsOf(exam).map(s => s.starts_at)].map(t => Date.parse(t)).filter(Number.isFinite));
    if (Number.isFinite(savedAt) && Number.isFinite(began) && savedAt < began) subs = [];
    for (const sub of subs) {
      if (sub.source === 'manual' || !Array.isArray(sub.questions)) continue;
      for (const copy of sub.questions) if (copy?.pool && !ids.has(copy.pool.id) && fixedCopy(copy, pool.get(copy.pool.id))) ids.add(copy.pool.id);
    }
    _fixedIds.set(given, { pool: EX.pool, at: EX.pool.updated_at, exam: exam.id, ids });
    return ids;
  }

  // What regrading one use does: 'changed' (with its new grade), 'same', 'hand' (points that
  // are not what the old key gave, or that the new key can't give, stay) or 'open' (no points).
  function regradeUse({ sub, n, oldQ, newQ }) {
    const grade = sub.grades?.questionGrades?.[`q-${n}`];
    if (!grade || grade.points === '' || grade.points == null) return { outcome: 'open' };
    const answers = sub.answers || {};
    const before = autoGrade(oldQ, answers, n), after = autoGrade(newQ, answers, n);
    // Within a hundredth: points kept to two decimals (scaled to new points, say) still match.
    const points = parseFloat(grade.points);
    if (!before || !after || !(Math.abs(points - before.points) <= 0.0101)) return { outcome: 'hand' };
    if (Math.abs(after.points - points) <= 0.0101) return { outcome: 'same' };
    return { outcome: 'changed', up: after.points > points, grade: { ...grade, points: after.points, status: after.status,
      comment: !grade.comment || grade.comment === before.comment ? after.comment || '' : grade.comment } };
  }

  // After the questions editor saved: its own questions whose key changed, where points were
  // given with the old key and would now differ. Pool questions keep their copies' keys. The
  // old key is judged at the new points: the save scaled the points given to them.
  async function offerRegradeAfterSave(exam, before) {
    if (!exam.submission_count || !canManage()) return;
    const old = new Map((before || []).filter(q => q?.id).map(q => [q.id, q]));
    const ids = new Set((exam.questions || []).filter(q => q.type !== 'text_only' && !isPoolItem(q) && old.get(q.id)?.type === q.type
      && gradingKeyOf(old.get(q.id)) !== gradingKeyOf(q)).map(q => q.id));
    if (!ids.size) return;
    const subs = await rpc('exam_submissions', { p_exam_id: exam.id });
    const found = new Map();
    for (const sub of subs || []) {
      if (sub.source === 'manual' || !sub.grades?.questionGrades) continue;
      subQuestions(exam, sub).forEach((q, i) => {
        if (!ids.has(q.id)) return;
        if (!found.has(q.id)) found.set(q.id, { id: q.id, question: q, uses: [] });
        found.get(q.id).uses.push({ sub, n: i + 1, oldQ: { ...old.get(q.id), points: q.points }, newQ: q, edited: seenOf(old.get(q.id)) !== seenOf(q) });
      });
    }
    const entries = [...found.values()];
    entries.forEach(entry => entry.uses.forEach(use => { use.result = regradeUse(use); }));
    if (entries.some(entry => entry.uses.some(use => use.result.outcome === 'changed'))) openKeyRegrade(exam, entries, { fromPool: false });
  }

  // The dialog: each question whose key changed, the key before and now, and what regrading
  // does to the points. A question whose text or options changed too is left unticked.
  function openKeyRegrade(exam, entries, { fromPool }) {
    entries.forEach(entry => {
      entry.uses.forEach(use => { use.result ||= regradeUse(use); });
      entry.edited = entry.uses.filter(use => use.edited).length;
    });
    const keyHtml = q => answerKey(q)?.html || '<span class="exam-muted">None</span>';
    const effectOf = entry => {
      const count = outcome => entry.uses.filter(use => use.result.outcome === outcome).length;
      const changed = entry.uses.filter(use => use.result.outcome === 'changed'), up = changed.filter(use => use.result.up).length;
      return [
        changed.length && `${countOf(changed.length, 'student')} ${changed.length === 1 ? 'gets' : 'get'} other points (${[up && `${up} more`, changed.length - up && `${changed.length - up} fewer`].filter(Boolean).join(', ')})`,
        count('same') && `${count('same')} ${count('same') === 1 ? 'keeps' : 'keep'} the same points`,
        count('hand') && `${count('hand')} ${count('hand') === 1 ? 'keeps' : 'keep'} points given by hand`,
        count('open') && `${count('open')} not graded yet`,
      ].filter(Boolean).join(', ');
    };
    const ov = overlay('exam-key-regrade', { wide: false });
    ov.title('Regrade with the New Answer Key');
    ov.body.innerHTML = `
      <p>${fromPool ? `${entries.length === 1 ? 'This answer key was' : 'These answer keys were'} changed in the pool after students got ${entries.length === 1 ? 'it' : 'them'}: their points are still by the old key.`
        : `You changed the answer key of ${entries.length === 1 ? 'a question' : 'questions'} students already have points for.`}</p>
      <div class="key-fixes">${entries.map((entry, i) => {
        const olds = [...new Map(entry.uses.map(use => [gradingKeyOf(use.oldQ), use.oldQ])).values()];
        return `<div class="key-fix">
          <label class="key-fix-head"><input type="checkbox" data-key-fix="${i}"${entry.edited ? '' : ' checked'}><span>${x(poolQuestionName(entry.question))}</span></label>
          <dl class="key-fix-keys">
            ${olds.map(q => `<dt>Before</dt><dd>${keyHtml(q)}</dd>`).join('')}
            <dt>Now</dt><dd>${keyHtml(entry.uses[0].newQ)}</dd>
          </dl>
          <p class="key-fix-effect">${x(effectOf(entry))}</p>
          ${entry.edited ? `<p class="form-hint">${entry.edited === entry.uses.length ? 'Its text changed too' : `For ${countOf(entry.edited, 'student')}, its text changed too`}: tick it only if the new key fits.</p>` : ''}
        </div>`;
      }).join('')}</div>
      <p class="form-hint">Points given by hand and comments stay.${exam.results_published ? ' Grades are released: students see the new ones at once.' : ''}</p>`;
    ov.foot.innerHTML = `<button type="button" class="btn-sm btn-secondary" data-close>Cancel</button>
      <button type="button" class="btn-sm btn-green" id="key-regrade-save"></button>`;
    const button = document.getElementById('key-regrade-save');
    const chosen = () => entries.filter((entry, i) => ov.body.querySelector(`[data-key-fix="${i}"]`)?.checked);
    // Each submission's change: the new keys of its copies, and its grades when points change.
    const changesOf = list => {
      const bySub = new Map();
      for (const entry of list) for (const use of entry.uses) {
        if (!bySub.has(use.sub.id)) bySub.set(use.sub.id, { sub: use.sub, keys: {}, questionGrades: null });
        const change = bySub.get(use.sub.id);
        if (use.item) (change.keys[use.item] ||= {})[use.poolId] = use.key;
        if (use.result.outcome === 'changed') (change.questionGrades ||= { ...(use.sub.grades?.questionGrades || {}) })[`q-${use.n}`] = use.result.grade;
      }
      return [...bySub.values()].filter(c => Object.keys(c.keys).length || c.questionGrades).map(({ sub, keys, questionGrades }) => ({
        submission: sub.id, ...(Object.keys(keys).length ? { keys } : {}), ...(questionGrades ? retotalled(exam, sub, questionGrades) : {}) }));
    };
    const update = () => {
      const changes = changesOf(chosen());
      const regraded = changes.filter(c => c.grades).length;
      button.disabled = !changes.length;
      button.innerHTML = `<i class="fa-solid fa-check"></i> ${regraded ? `Regrade ${countOf(regraded, 'student')}` : 'Use the new key'}`;
    };
    ov.body.onchange = update;
    update();
    button.onclick = async () => {
      const changes = changesOf(chosen());
      if (!changes.length) return;
      button.disabled = true;
      try {
        await rpc('exam_update_answer_keys', { p_exam_id: exam.id, p_changes: changes });
      } catch (error) {
        button.disabled = false;
        return toast(/not installed/.test(error.message) ? 'Regrading needs the update: run supabase/exams/2-functions.sql in Supabase' : `Regrade failed: ${error.message}`, 'err');
      }
      ov.close();
      const regraded = changes.filter(c => c.grades).length;
      toast(regraded ? `Regraded ${countOf(regraded, 'student')}` : `New answer key given to ${countOf(changes.length, 'paper')}`, 'ok');
      if (S.section === 'exams' && EX.view === 'submissions' && EX.examId === exam.id) await refreshAfterChange(exam.id);
    };
    ov.open();
  }

  // ── Changing an exam students have taken, or are taking ──
  // What a save of the questions editor changes, by question id: a question removed or added,
  // one whose text or options changed, new points, and a pool item's draw (how many, from which
  // modules and types, what it leaves out). Papers already in keep what they drew from the pool;
  // students taking the exam get the new version at their next check-in.
  // What the exam page compares to clear an answer (questionHash in exam/js/taking.js).
  const pageHashOf = q => canonical([q.type, q.prompt || '', q.options || [], q.images || [], q.unit || '', q.language || '',
    q.content || '', q.template || '', q.allowed || '', q.allowed_chars || '']);
  const sortedList = list => (Array.isArray(list) ? list.map(String).sort() : []);
  function examChanges(before, after) {
    const keep = list => new Map((list || []).filter(q => q?.id && q.type !== 'text_only').map(q => [q.id, q]));
    const old = keep(before), now = keep(after);
    const changes = [];
    for (const [id, q] of old) if (!now.has(id)) changes.push({ id, q, removed: true });
    for (const [id, q] of now) {
      const o = old.get(id);
      if (!o) { changes.push({ id, q, added: true }); continue; }
      const c = { id, q, old: o };
      if (isPoolItem(q)) {
        if (poolCount(q) !== poolCount(o)) c.count = [poolCount(o), poolCount(q)];
        if (canonical([sortedList(o.modules), sortedList(o.kinds)]) !== canonical([sortedList(q.modules), sortedList(q.kinds)])) c.filter = true;
        const before = new Set(sortedList(o.exclude));
        const leftOut = sortedList(q.exclude).filter(p => !before.has(p));
        if (leftOut.length) c.leftOut = leftOut;
      } else {
        if (seenOf(q) !== seenOf(o)) c.seen = true;
        if (pageHashOf(q) !== pageHashOf(o)) c.page = true;
      }
      if (questionMaxPoints(q) !== questionMaxPoints(o)) c.points = [questionMaxPoints(o), questionMaxPoints(q)];
      if (c.count || c.filter || c.leftOut || c.seen || c.page || c.points) changes.push(c);
    }
    return changes;
  }

  // For one change, over the papers in: how many drew or had the question, answered it, have
  // points for it, and (a pool item) drew a question it now leaves out.
  function paperStats(c, exam, papers) {
    const stats = { had: 0, answered: 0, pointed: 0, leftOut: 0 };
    for (const sub of papers) {
      let had = false, answered = false, pointed = false, leftOut = false;
      subQuestions(exam, sub).forEach((q, i) => {
        if (isPoolItem(c.q) ? q.pool?.item !== c.id : q.id !== c.id) return;
        had = true;
        if (!answerIsEmpty(q, sub, i + 1)) answered = true;
        if (Number.isFinite(parseFloat(sub.grades?.questionGrades?.[`q-${i + 1}`]?.points))) pointed = true;
        if (c.leftOut?.includes(q.pool?.id)) leftOut = true;
      });
      stats.had += had; stats.answered += answered; stats.pointed += pointed; stats.leftOut += leftOut;
    }
    return stats;
  }

  // What a change does to papers already in, and to students taking the exam now: lines, each
  // risky (worth asking before saving) or not.
  function changeEffects(c, { exam, papers, submitted, live }) {
    const pool = isPoolItem(c.q), s = papers ? paperStats(c, exam, papers) : null;
    const done = [], now = [];
    const say = (list, text, risky = true) => list.push({ text, risky });
    if (submitted) {
      if (c.removed && pool) {
        if (!s) say(done, 'The questions it drew go from their papers: the answers are kept aside, and their points come off the totals.');
        else if (s.had) say(done, `${countOf(s.had, 'paper')} drew from it: those questions go from ${s.had === 1 ? 'it' : 'them'}, the answers kept aside${s.pointed ? `, and the points given to ${s.pointed} come off their totals` : ''}.`);
        else say(done, 'No paper drew from it.', false);
      } else if (c.removed) {
        if (!s) say(done, 'Their answers to it are kept aside, and its points come off their totals.');
        else if (s.answered) say(done, `${countOf(s.answered, 'student')} answered it: the answers are kept aside${s.pointed ? `, and the points given to ${s.pointed} come off their totals` : ''}.`);
        else if (s.pointed) say(done, `Nobody answered it, but the points given to ${s.pointed} come off their totals.`);
        else say(done, 'Nobody answered it.', false);
      } else if (c.added && pool) say(done, 'Papers already in don\'t get its questions.', false);
      else if (c.added) say(done, 'They never saw it, yet it counts in their totals: graded papers go back to Partly graded until it has points.');
      else {
        if (c.seen) {
          if (!s || s.answered) say(done, `${s ? countOf(s.answered, 'student') : 'They'} answered the earlier version: ${s?.answered === 1 ? 'the answer and its points stay' : 'the answers and their points stay'} with it.`);
          else say(done, 'Nobody answered it yet.', false);
        }
        if (c.count) say(done, `Papers already in keep the ${c.count[0]} ${c.count[0] === 1 ? 'question' : 'questions'} they drew; new papers draw ${c.count[1]}, so students are marked out of different totals.`);
        if (c.leftOut) {
          if (!s) say(done, 'A paper that drew a question you now leave out keeps it: grade it as it is.');
          else if (s.leftOut) say(done, `${countOf(s.leftOut, 'paper')} drew a question you now leave out and ${s.leftOut === 1 ? 'keeps it' : 'keep it'}: grade it as it is.`);
          else say(done, 'No paper drew the questions you now leave out.', false);
        } else if (c.filter) say(done, 'Papers already in keep the questions they drew.', false);
        if (c.points) say(done, `${fmt(c.points[0])} → ${fmt(c.points[1])} points${pool ? ' each' : ''}: points given keep their share, so full stays full and half stays half.`, false);
      }
    }
    if (live) {
      if (c.removed) say(now, pool ? 'Its questions go from their page, with their answers.' : 'It goes from their page, with their answer.');
      else if (c.added) say(now, pool ? 'Its questions are drawn and added to their page.' : 'It is added to their page, marked as new.', false);
      else {
        if (c.page) say(now, 'Their answer to it is cleared, and the question is marked as changed to answer again.');
        if (c.count) {
          const n = Math.abs(c.count[1] - c.count[0]);
          say(now, c.count[1] > c.count[0] ? (n === 1 ? 'Each gets one more question, added to their page.' : `Each gets ${n} more questions, added to their page.`)
            : n === 1 ? 'Each loses the last question drawn, with its answer.' : `Each loses the last ${n} questions drawn, with their answers.`);
        }
        if (c.filter || c.leftOut) say(now, 'A question they drew that no longer fits (left out, or of a module or type no longer chosen) is swapped for another, and its answer is lost.');
      }
    }
    return { done, now };
  }

  // Before saving: when the save changes papers already in, or what students taking the exam
  // have, in a way that loses or changes answers or points, the dialog says what and asks.
  // Points alone just keep their share, without asking.
  async function confirmExamChanges(exam, changes) {
    const open = examStatus(exam).key === 'open';
    if (!changes.length || !(exam.submission_count || open)) return true;
    const [subs, attempts] = await Promise.all([
      exam.submission_count ? rpc('exam_submissions', { p_exam_id: exam.id }).catch(() => null) : [],
      open ? rpc('exam_attempts', { p_exam_id: exam.id }).catch(() => null) : [],
    ]);
    const papers = subs ? subs.filter(s => s.source !== 'manual') : null;
    const submitted = papers ? papers.length : exam.submission_count || 0;
    const sent = new Set((papers || []).map(s => (s.exam_code ? `code:${s.exam_code}` : s.student_no)));
    // Taking it now: checked in within two minutes and not submitted (unknown: assume some are).
    const taking = !open ? 0 : attempts ? attempts.filter(a => a.live && !sent.has(a.who)).length : null;
    const rows = changes.map(c => ({ c, ...changeEffects(c, { exam, papers, submitted, live: taking !== 0 }) }))
      .filter(r => r.done.length || r.now.length);
    if (!rows.some(r => [...r.done, ...r.now].some(e => e.risky))) return true;
    const who = [submitted && `${countOf(submitted, 'student')} ${submitted === 1 ? 'has' : 'have'} submitted`,
      taking && `${countOf(taking, 'student')} ${taking === 1 ? 'is' : 'are'} taking it now`,
      taking === null && 'it is open now'].filter(Boolean);
    const kindOf = c => (c.removed ? 'Deleted' : c.added ? 'New' : 'Changed');
    const nameOf = c => (isPoolItem(c.q) ? `Pool item: ${poolCount(c.q)} × ${fmt(questionMaxPoints(c.q))} points, ${poolSummary({ modules: [], kinds: [], ...c.q })}` : poolQuestionName(c.q));
    const lines = list => list.map(e => x(e.text)).join('<br>');
    return new Promise(resolve => {
      let settled = false;
      const finish = ok => { if (settled) return; settled = true; ov.close(); resolve(ok); };
      const ov = overlay('exam-paper-changes', { wide: false, onClose: () => { finish(false); return true; } });
      ov.title(taking !== 0 ? 'The Exam Is Running' : 'Students Have Submitted');
      ov.body.innerHTML = `
        <p>${x(who.join(' and ').replace(/^./, ch => ch.toUpperCase()))}. Saving changes what they have:</p>
        <div class="key-fixes">${rows.map(r => `<div class="key-fix paper-change">
          <p class="paper-change-head"><span class="paper-change-kind">${kindOf(r.c)}</span><span>${x(nameOf(r.c))}</span></p>
          <dl class="key-fix-keys">
            ${r.done.length ? `<dt>Submitted</dt><dd>${lines(r.done)}</dd>` : ''}
            ${r.now.length ? `<dt>Taking it now</dt><dd>${lines(r.now)}</dd>` : ''}
          </dl></div>`).join('')}</div>
        ${taking !== 0 ? '<p class="form-hint">Students taking it get the changes within half a minute.</p>' : ''}`;
      ov.foot.innerHTML = `<button type="button" class="btn-sm btn-secondary" data-close>Cancel</button>
        <button type="button" class="btn-sm btn-green" id="paper-changes-save"><i class="fa-solid fa-floppy-disk"></i> Save</button>`;
      document.getElementById('paper-changes-save').onclick = () => finish(true);
      ov.open();
      setTimeout(() => document.getElementById('paper-changes-save')?.focus(), 60);
    });
  }

  function updateGradingTotal() {
    let total = 0;
    // Points out of range count once corrected (Save asks for that).
    document.querySelectorAll('#exam-grade-body [data-grade-points]:not(.field-error)').forEach(input => { total += parseFloat(input.value) || 0; });
    const questions = _grading.questions;
    const max = questions.length ? totalPoints(questions) : parseFloat(_grading.exam.base) || 100;
    document.getElementById('grading-total').textContent = fmt(total);
    document.getElementById('grading-base').textContent = fmt(max > 0 ? total / max * (parseFloat(_grading.exam.base) || 100) : 0);
    return { total, max };
  }

  // Graded once every question has points; partial grading and comments are kept either way.
  // nextId: the submission to grade next, on the same page; else back to the grades list
  // (unless leave is false: the caller goes on). True once saved.
  async function saveGrades(nextId = null, { leave = true } = {}) {
    if (!_grading) return true;
    const { exam, sub, questions } = _grading;
    for (const input of document.querySelectorAll('#exam-grade-body [data-grade-points]')) {
      const item = input.closest('[data-q]');
      const problem = pointsProblem(input.value, parseFloat(item.dataset.max));
      if (!problem) continue;
      input.classList.add('field-error');
      toast(`${item.querySelector('.gq-title').textContent}: ${problem}.`, 'err');
      bringIntoView(item);
      input.focus({ preventScroll: true });
      return false;
    }
    const { total, max } = updateGradingTotal();
    const questionGrades = {};
    let allFilled = questions.length > 0 || document.getElementById('points-q-total')?.value.trim() !== '';
    questions.forEach((q, i) => {
      const n = i + 1;
      if (q.type === 'text_only') { questionGrades[`q-${n}`] = { points: '', status: 'confirmed', comment: '' }; return; }
      const raw = document.getElementById(`points-q-${n}`).value.trim();
      if (raw === '') allFilled = false;
      const marked = document.getElementById(`grading-q-${n}`).dataset.status;
      questionGrades[`q-${n}`] = {
        points: raw === '' ? '' : parseFloat(raw),
        status: raw === '' ? 'ungraded' : marked !== 'ungraded' ? marked : statusOfPoints(raw, questionMaxPoints(q)),
        comment: document.getElementById(`comment-q-${n}`).value.trim(),
      };
    });
    const grades = {
      totalScore: total.toFixed(1), maxScore: max,
      percentage: `${(max > 0 ? total / max * 100 : 0).toFixed(1)}%`,
      feedback: document.getElementById('grading-feedback').value.trim(),
      gradedAt: new Date().toISOString(), gradedBy: S.access?.email || '',
      questionGrades,
    };
    const buttons = document.querySelectorAll('#grading-save, #grading-save-next');
    buttons.forEach(b => { b.disabled = true; });
    try {
      const status = allFilled ? 'graded' : 'submitted';
      await rpc('exam_save_grades', { p_submission_id: sub.id, p_grades: grades, p_status: status });
      toast(allFilled ? 'Graded' : 'Saved; some questions still have no points', 'ok');
      _grading.snapshot = gradingSnapshot();
      // Saved as sent: the list here changes at once, and the rest (other graders' work) catches
      // up behind, so the next student opens without waiting.
      for (const held of [sub, EX.submissions.find(s => s.id === sub.id)]) if (held) Object.assign(held, { grades, status });
      const held = examById(exam.id);
      if (held) held.graded_count = EX.submissions.filter(s => s.status === 'graded' && s.source !== 'manual').length;
      if (!leave || !onGradingPage()) return true;
      // On to the next one on the same page, or back to the list (which loads afresh).
      const next = nextId && EX.submissions.find(s => s.id === nextId);
      if (next) {
        openGrading(examById(exam.id) || exam, next);
        refreshAfterChange(exam.id).catch(() => { });
      } else await leaveGradingPage(true);
      return true;
    } catch (error) {
      toast('Save failed: ' + error.message, 'err');
      return false;
    } finally {
      buttons.forEach(b => { b.disabled = false; });
    }
  }


  // ── Grades for EIS: in the order EIS lists them ──
  function showEisGrades(exam) {
    const anonymous = exam.sign_in === 'anonymous';
    const byKey = new Map(EX.submissions.map(s => [anonymous ? s.exam_code : s.student_no, s]));
    const keys = anonymous ? EX.data.codes : EX.data.students.map(studentKey);
    const names = new Map(EX.data.students.map(s => [studentKey(s), s.full_name || s.email]));
    // A grade as it stands: a partly graded submission counts the points given so far.
    const rows = keys.map(key => {
      const s = byKey.get(key);
      const has = !!s?.grades && Number.isFinite(parseFloat(s.grades.totalScore));
      return { key, name: anonymous ? key : names.get(key) || key, grade: has ? eisGrade(s.grades, exam.base) : '',
        partial: has && s.status !== 'graded', submitted: !!s && s.source !== 'manual' };
    });
    const partial = rows.filter(r => r.partial).length;
    const waiting = rows.filter(r => r.submitted && !r.grade).length;
    const missing = keys.length ? '' : `<p class="exam-error">Paste the ${anonymous ? 'exam codes' : 'class list'} on the Students tab first: EIS's order comes from there.</p>`;
    const notes = [partial && `${partial} partly graded: their grade counts the points given so far.`,
      waiting && `${waiting} submitted but not graded yet: left blank.`].filter(Boolean);
    const ov = overlay('exam-eis', { wide: false });
    ov.title(`Grades for EIS: ${examTitle(exam)}`);
    ov.body.innerHTML = `${missing}
      <p class="form-hint">Out of ${fmt(exam.base)}, in the order of the ${anonymous ? 'exam codes' : 'class list'}. Blank: no grade yet.</p>
      ${notes.length ? `<p class="form-hint eis-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>${x(notes.join(' '))}</span></p>` : ''}
      <div class="data-table-container eis-table"><table class="data-table"><thead><tr><th>#</th><th>Name</th><th>Total</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr><td>${i + 1}.</td><td>${x(r.name)}</td><td><strong>${x(r.grade)}</strong>${r.partial ? ' <span class="eis-partial" title="The points given so far">partly graded</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    ov.foot.innerHTML = `<button class="btn-sm btn-secondary" type="button" data-eis-copy="both"><i class="fa-solid fa-copy" style="margin-right:5px"></i>Copy ${anonymous ? 'exam codes' : 'names'} and grades</button>
      <button class="btn-sm" type="button" data-eis-copy="grades"><i class="fa-solid fa-copy" style="margin-right:5px"></i>Copy grades</button>`;
    ov.foot.onclick = async e => {
      const which = e.target.closest('[data-eis-copy]')?.dataset.eisCopy;
      if (!which) return;
      // With the headings EIS expects: Name (the name, or the exam code) and Total.
      const text = [which === 'grades' ? 'Total' : 'Name\tTotal', ...rows.map(r => which === 'grades' ? r.grade : `${r.name}\t${r.grade}`)].join('\n');
      try { await navigator.clipboard.writeText(text); toast('Copied', 'ok'); } catch { toast('Could not copy', 'err'); }
    };
    ov.open();
  }

  // EIS takes two decimals: 72.35, 72.4 or 72, as the grade has them.
  function eisGrade(grades, base) {
    const total = parseFloat(grades.totalScore), max = parseFloat(grades.maxScore), scale = parseFloat(base) || 100;
    if (!Number.isFinite(total)) return '';
    return String(Math.round((Number.isFinite(max) && max > 0 ? total / max * scale : total) * 100) / 100);
  }


  // ── PDF and ZIP exports (libraries load on first use) ──
  const LIBS = {
    jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    autotable: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.28/jspdf.plugin.autotable.min.js',
    jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    // A student's PDF answer, drawn page by page into their graded exam.
    pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    pdfjsWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  };
  const _scripts = {};
  function loadScript(src) {
    return _scripts[src] || (_scripts[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => { delete _scripts[src]; reject(new Error('Could not load the export library.')); };
      document.head.appendChild(s);
    }));
  }
  async function newPdf() {
    localTimes();
    await loadScript(LIBS.jspdf);
    await loadScript(LIBS.autotable);
    const doc = new window.jspdf.jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const clean = t => (typeof t === 'string' ? t.replace(/[\u202f\u2009\u00a0]/g, ' ') : t);
    const text = doc.text.bind(doc);
    doc.text = (t, ...rest) => text(Array.isArray(t) ? t.map(clean) : clean(t), ...rest);
    return doc;
  }
  // The course as the PDFs name it: code and title, the semester, the lecturers.
  function courseInfo() {
    const key = JSON.stringify([EX.course, EX.isArchive]);
    const header = COURSE_HEADERS.get(key) || {};
    const assigned = (typeof COURSE_LECTURERS !== 'undefined' && COURSE_LECTURERS.get(key)) || [];
    const lecturers = (assigned.length ? assigned.map(l => l.name)
      : Object.keys(header).filter(k => /^professor\d+$/.test(k)).map(k => header[k])).map(n => String(n || '').trim()).filter(Boolean);
    return {
      code: header.code || EX.course, title: header.title || '',
      name: [header.code || EX.course, header.title].filter(Boolean).join(' '),
      semester: [header.semester, header.year].filter(Boolean).join(' '), lecturers,
    };
  }
  // Exported files' names: the course code in capitals, the other words in Title Case ("of", "and"…
  // small but the first), spaces between: "CE 213 Midterm Exam Grades.pdf". A student's name and
  // an exam code stay as they are (EIS codes such as "aAauC" and "AAauc" are different students).
  const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'with']);
  const titleCase = text => String(text ?? '').trim().split(/\s+/).filter(Boolean)
    .map((w, i) => (i && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (m, before, c) => before + c.toUpperCase())))
    .join(' ');
  const courseCode = () => String(courseInfo().code || '').replace(/_(Fall|Spring|Summer)(\d{4})?$/i, '').replace(/[_\s]+/g, ' ').trim().toUpperCase();
  const fileTitle = (...words) => fileSafe([courseCode(), ...words.filter(Boolean).map(titleCase)].join(' '));
  // An exam's export: its course and name, the group chosen (exports of one group say so), what it is.
  const examFile = (exam, ...words) => fileTitle(examTitle(exam), chosenGroupLabel(exam), ...words);
  const whoFile = sub => fileSafe(sub.exam_code || sub.student_name || shownNo(sub.student_no)) || 'Student';

  // A choice in a dialog: the parts of a pill (two to four), the chosen one's colour sliding to
  // it, as the Exams | Question pool switch. Its value is in data-value; a click on a part
  // changes it (onSegPick in the dialog's body). An option's title is its tooltip.
  const segPickHtml = (name, options, value, label = '') => {
    const at = Math.max(0, options.findIndex(o => o.value === value));
    return `<div class="seg-pick" role="radiogroup" data-seg="${name}" data-value="${x(options[at]?.value ?? '')}" style="--n:${options.length};--at:${at}"${label ? ` aria-label="${x(label)}"` : ''}>${options.map((o, i) =>
      `<button type="button" role="radio" aria-checked="${i === at}" data-seg-value="${x(o.value)}" data-seg-at="${i}"${o.title ? ` title="${x(o.title)}"` : ''}>${x(o.label)}</button>`).join('')}</div>`;
  };
  function onSegPick(e) {
    const btn = e.target.closest('[data-seg-value]');
    const pick = btn?.closest('.seg-pick');
    if (!pick || pick.dataset.value === btn.dataset.segValue) return null;
    pick.dataset.value = btn.dataset.segValue;
    pick.style.setProperty('--at', btn.dataset.segAt);
    pick.querySelectorAll('[data-seg-value]').forEach(b => b.setAttribute('aria-checked', String(b === btn)));
    return pick;
  }
  // A dialog's option: its name, then the choice, in two columns that line up row under row. The
  // name's title says more, on hover.
  const paperRow = (label, control, { id = '', title = '' } = {}) => `<div class="paper-row">
      <${id ? `label for="${id}"` : 'span'} class="paper-row-label"${title ? ` title="${x(title)}"` : ''}>${label}</${id ? 'label' : 'span'}>
      <div class="paper-row-control">${control}</div></div>`;

  // A PDF to look at: in a new tab, the browser's viewer (which can print it, or save it too).
  // The tab opens at once, while the click counts (later, browsers block it), and shows the PDF
  // when it is ready; blocked all the same, the PDF is downloaded instead. make: the PDF (a
  // jsPDF document), name: its title.
  const _openedPdfs = [];
  async function openPdf(make, name) {
    localTimes(); // asked before the tab takes the click
    const tab = window.open('', '_blank');
    try {
      if (tab) {
        tab.document.title = name;
        tab.document.body.innerHTML = '<p style="margin:40vh 0 0;font:15px system-ui,sans-serif;color:#777;text-align:center">Preparing…</p>';
      }
    } catch { }
    let doc;
    try { doc = await make(); }
    catch (error) { tab?.close(); throw error; }
    doc.setProperties({ title: name });
    if (!tab || tab.closed) {
      doc.save(`${name}.pdf`);
      if (!tab) toast('The browser blocked the new tab, so the PDF was downloaded');
      return;
    }
    const url = URL.createObjectURL(doc.output('blob'));
    tab.location.href = url;
    // The last few stay readable (the viewer may read the file again to save it).
    _openedPdfs.push(url);
    while (_openedPdfs.length > 3) URL.revokeObjectURL(_openedPdfs.shift());
  }

  // Graded exams, or the submitted ones (ungraded: as handed in, without points, comments or the
  // correct answers; an uploaded file shown by a picture of it or its text, the files themselves
  // being in Submitted files): one PDF, to print in one go (each student from a cover of their
  // own, their pages numbered on their own), or a PDF each in a ZIP, to send or file apart. When
  // questions were changed in the pool after the exam, the graded ones can print them as they are
  // now. The cover and the page header can be set first, folded away (as the exam paper's).
  const GRADED_AS_KEY = 'exam_graded_as';
  function openGradedExport(exam, subs, { selected = false, ungraded = false } = {}) {
    if (!subs.length) return toast('No submissions to download');
    let as = 'pdf';
    try { if (localStorage.getItem(GRADED_AS_KEY) === 'zip') as = 'zip'; } catch { }
    const anonymous = signInOf(exam) === 'anonymous';
    const fixed = canManage() && !ungraded ? fixedPoolIds(exam, subs).size : 0;
    const of = selected ? ', selected' : chosenGroupLabel(exam) ? `, ${chosenGroupLabel(exam)}` : '';
    const ov = overlay('exam-graded', { wide: false });
    ov.title(`${ungraded ? 'Submitted Exams' : 'Graded Exams'}: ${examTitle(exam)}`);
    const changed = `${fixed === 1 ? 'A question was' : `${fixed} questions were`} changed in the pool after the exam`;
    const main = `<div class="paper-rows">
        ${paperRow('File', segPickHtml('graded-as', [
          { value: 'pdf', label: 'One PDF', title: 'All in one file, each student from their own cover' },
          { value: 'zip', label: 'A PDF each (ZIP)', title: `One file per student, named by ${anonymous ? 'exam code' : 'name'}` }], as, 'File'))}
        ${fixed ? paperRow('Pool questions', segPickHtml('graded-fixed', [
          { value: 'taken', label: 'As taken', title: 'As the students had them' },
          { value: 'now', label: 'As now', title: 'As they are in the pool now' }], printFixed(exam) ? 'now' : 'taken', 'Pool questions'),
          { title: `${changed}. The students' papers keep the originals.` }) : ''}
      </div>`;
    ov.body.innerHTML = paperDialogHtml(exam, { group: coverGroupOf(exam), ending: ungraded ? 'submitted' : 'grade', main, mainLabel: 'Exams' });
    ov.foot.innerHTML = `<span class="foot-start pf-count">${x(`${countOf(subs.length, anonymous ? 'exam code' : 'student')}${of}`)}</span>
      <button type="button" class="btn-sm btn-secondary" data-close>Cancel</button>
      <button type="button" class="btn-sm btn-secondary" id="graded-open" ${as === 'zip' ? 'hidden' : ''}><i class="fa-solid fa-up-right-from-square" aria-hidden="true"></i>Open</button>
      <button type="button" class="btn-sm" id="graded-go"><i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i>Download</button>`;
    const open = document.getElementById('graded-open');
    ov.body.onclick = e => {
      if (onPaperDialogClick(e, ov.body, exam)) return;
      const pick = onSegPick(e);
      if (pick?.dataset.seg === 'graded-as') open.hidden = pick.dataset.value === 'zip';
      if (pick?.dataset.seg === 'graded-fixed') setPrintFixed(exam, pick.dataset.value === 'now');
    };
    ov.body.oninput = e => paperFormInput(ov.body, exam, e);
    const go = document.getElementById('graded-go');
    const name = examFile(exam, ungraded ? 'Submitted Exams' : 'Graded Exams');
    // Open: the one PDF, in a new tab; Download: the PDF or the ZIP.
    const run = async (btn, view) => {
      const zip = ov.body.querySelector('[data-seg="graded-as"]').dataset.value === 'zip';
      try { localStorage.setItem(GRADED_AS_KEY, zip ? 'zip' : 'pdf'); } catch { }
      savePaperForm(ov.body, exam, coverGroupOf(exam));
      const face = btn.innerHTML;
      const buttons = [...ov.foot.querySelectorAll('button')];
      buttons.forEach(b => { b.disabled = true; });
      const busy = text => { btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>${x(text)}`; };
      busy('Preparing…');
      try {
        if (view) await openPdf(() => gradedPaperPdf(exam, subs, { ungraded }), name);
        else if (zip) await gradedZip(exam, subs, name, (i, n) => busy(`Preparing ${NUMBER.format(i)} of ${NUMBER.format(n)}…`), ungraded);
        else (await gradedPaperPdf(exam, subs, { ungraded })).save(`${name}.pdf`);
        ov.close();
      } catch (error) {
        toast(`${view ? 'Opening' : 'Export'} failed: ${error.message}`, 'err');
      } finally {
        buttons.forEach(b => { b.disabled = false; });
        btn.innerHTML = face;
      }
    };
    open.onclick = () => run(open, true);
    go.onclick = () => run(go, false);
    ov.open();
  }

  // A PDF each, named as the submitted files' folders (the name, or the exam code).
  async function gradedZip(exam, subs, name, progress, ungraded = false) {
    await loadScript(LIBS.jszip);
    const zip = new window.JSZip(), names = zipFolders(subs);
    for (const [i, sub] of subs.entries()) {
      progress?.(i + 1, subs.length);
      zip.file(`${names.get(sub.id)}.pdf`, (await gradedPaperPdf(exam, [sub], { ungraded })).output('blob'));
    }
    saveBlob(await zip.generateAsync({ type: 'blob' }), `${name}.zip`);

  }
  // A file answer in the submission's PDF (shown: it is drawn under this line).
  function fileAnswerText(sub, n, shown = false) {
    const file = answerFile(sub, n);
    const given = sub.answers?.[`ans-${n}`];
    if (file) return `File: ${file.name} (${formatBytes(file.size)})${shown ? '' : ', in the ZIP'}${given === UNCONFIRMED ? '; uploaded, but not confirmed' : given == null || given === '' ? '; removed by the student' : ''}`;
    return given?.name ? 'File deleted' : given === UNCONFIRMED ? UNCONFIRMED_TEXT : '';
  }

  // ── The files students uploaded, in their graded exams ──
  // Under the file's line, what the student handed in, as it looks: an image as it is, a PDF's
  // pages, a text or code file's text, and an AutoCAD drawing (DWG, DXF) by the preview AutoCAD
  // saves inside it (the drawing as last saved, as its Open dialog shows it). Other files
  // (Word, Excel, ZIP…) only by name. Each preview is { kind: 'image' | 'drawing' | 'pages' |
  // 'text' | 'note', … }, keyed by submission and question.
  const FILE_PAGES_MAX = 10;      // a PDF's pages shown, at most
  const FILE_LINES_MAX = 400;     // a text file's lines
  const FILE_TEXT_BYTES = 2 << 20;
  const PREVIEW_SIDE = 1600;      // px: an image's longest side in the PDF
  const IMAGE_FILE = /\.(png|jpe?g|jfif|gif|webp|bmp|avif)$/i;
  const TEXT_FILE = /\.(txt|text|md|csv|tsv|log|ini|cfg|conf|json|xml|ya?ml|html?|css|js|mjs|ts|py|m|r|rmd|sql|c|h|cc|cpp|hpp|cs|java|kt|go|rs|php|rb|pl|lua|sh|bat|ps1|ino|vb|bas|f|f90|for|tex|bib|lsp|scr|asm|s|v|vhdl?|swift|dart|scala|jl|gcode|nc)$/i;
  const PROSE_FILE = /\.(txt|text|md)$/i; // in the paper's letters; the rest as code
  const OTHER_FILE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|zip|rar|7z|gz|tar|exe|dll|mat|mlx|ipynb|dwf|skp|rvt|ifc|3dm|step|stp|iges?|stl|obj|fbx|blend|psd|ai|eps|heic|heif|mp[34]|mov|avi|wav)$/i;

  async function filePreviews(exam, subs, blobs = null) {
    const jobs = [], out = new Map();
    for (const sub of subs) {
      subQuestions(exam, sub).forEach((q, i) => {
        const file = q.type === 'attachment' ? answerFile(sub, i + 1) : null;
        if (file) jobs.push({ key: `${sub.id}:${i + 1}`, file });
      });
    }
    // Three at a time.
    const work = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        let blob = blobs?.get(job.file.path);
        try { blob ||= await downloadBlob(job.file.path); }
        catch { out.set(job.key, { kind: 'note', text: 'The file could not be downloaded to show it here.' }); continue; }
        out.set(job.key, await filePreview(job.file.name || '', blob));
      }
    };
    await Promise.all([work(), work(), work()]);
    return out;
  }

  async function filePreview(name, blob) {
    try {
      if (/\.dwg$/i.test(name)) {
        const picture = dwgPreview(new Uint8Array(await blob.arrayBuffer()));
        const image = picture && await paperPicture(picture, { drawing: true });
        return image ? { kind: 'drawing', ...image } : { kind: 'note', text: 'No preview: the drawing was saved without one.' };
      }
      if (/\.dxf$/i.test(name)) {
        const picture = dxfPreview(await blob.text());
        const image = picture && await paperPicture(picture, { drawing: true });
        return image ? { kind: 'drawing', ...image } : { kind: 'note', text: 'No preview: the drawing was saved without one.' };
      }
      if (/\.pdf$/i.test(name) || blob.type === 'application/pdf') return await pdfPagesOf(blob);
      if (IMAGE_FILE.test(name) || (/^image\//.test(blob.type) && !OTHER_FILE.test(name))) {
        const image = await paperPicture(blob);
        return image ? { kind: 'image', ...image } : { kind: 'note', text: 'This image could not be drawn here.' };
      }
      if (OTHER_FILE.test(name) || blob.size > FILE_TEXT_BYTES) return null;
      return await textPreview(name, blob);
    } catch {
      return { kind: 'note', text: 'The file could not be read to show it here.' };
    }
  }

  // An image as JPEG on white for the PDF, at most PREVIEW_SIDE px; a photo upright. A drawing
  // on AutoCAD's dark background is turned to paper's: white, with white lines black (as
  // AutoCAD prints colour 7), the colours as they are.
  async function paperPicture(blob, { drawing = false } = {}) {
    let bitmap;
    try { bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch { try { bitmap = await createImageBitmap(blob); } catch { return null; } }
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: drawing });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    if (drawing) onPaper(ctx, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/jpeg', drawing ? 0.95 : 0.82), w: canvas.width, h: canvas.height };
  }
  function onPaper(ctx, w, h) {
    const image = ctx.getImageData(0, 0, w, h), d = image.data;
    // The background: the corners' colour.
    const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
    const bg = [0, 1, 2].map(c => corners.reduce((sum, i) => sum + d[i + c], 0) / 4);
    if (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2] > 70) return;
    for (let i = 0; i < d.length; i += 4) {
      // The background white; greys (white lines, their edges) the other way round.
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) < 36) d[i] = d[i + 1] = d[i + 2] = 255;
      else if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 40) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
    }
    ctx.putImageData(image, 0, 0);
  }

  // The preview inside a DWG (AutoCAD saves one since R13): a BMP, or since 2013 a PNG. Its
  // place is at byte 0x0D; the section starts with a sentinel, then the size, how many images,
  // and each one's code (2 BMP, 6 PNG), place and size. Null when there is none.
  const DWG_PREVIEW = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];
  function dwgPreview(bytes) {
    if (bytes.length < 0x40 || bytes[0] !== 0x41 || bytes[1] !== 0x43) return null; // "AC1018"…
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sentinelAt = at => at >= 0 && at + 16 <= bytes.length && DWG_PREVIEW.every((b, i) => bytes[at + i] === b);
    let start = view.getUint32(0x0D, true);
    if (!sentinelAt(start)) {
      start = -1;
      for (let i = 0, end = Math.min(bytes.length - 16, 16 << 20); i < end; i++) if (bytes[i] === 0x1F && sentinelAt(i)) { start = i; break; }
      if (start < 0) return null;
    }
    let p = start + 20;
    const count = bytes[p++] || 0;
    const entries = [];
    for (let i = 0; i < count && p + 9 <= bytes.length; i++, p += 9) entries.push({ code: bytes[p], at: view.getUint32(p + 1, true), size: view.getUint32(p + 5, true) });
    // The data follow the list in its order, when a place given does not hold it.
    let next = p;
    for (const e of entries) { e.next = next; next += e.size; }
    const dataOf = (e, ok) => [e.at, e.next].map(at => (e.size && at + e.size <= bytes.length ? bytes.subarray(at, at + e.size) : null)).find(data => data && ok(data)) || null;
    const png = entries.find(e => e.code === 6);
    const pngData = png && dataOf(png, d => d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4E && d[3] === 0x47);
    if (pngData) return new Blob([pngData], { type: 'image/png' });
    const bmp = entries.find(e => e.code === 2);
    const bmpData = bmp && dataOf(bmp, d => [12, 40, 52, 56, 108, 124].includes(new DataView(d.buffer, d.byteOffset, 4).getUint32(0, true)));
    return bmpData ? bmpFile(bmpData) : null;
  }
  // A DXF's THUMBNAILIMAGE section: the same BMP, in hex lines (group 310).
  function dxfPreview(text) {
    const section = /\n\s*2\s*\r?\n\s*THUMBNAILIMAGE\s*\r?\n([\s\S]*?)\n\s*0\s*\r?\n\s*ENDSEC/.exec(text);
    if (!section) return null;
    const lines = section[1].split(/\r?\n/).map(l => l.trim());
    let hex = '';
    for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i] === '310') hex += lines[i + 1];
    if (hex.length < 80 || !/^[0-9a-f]+$/i.test(hex)) return null;
    const bytes = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return bytes[0] === 0x89 && bytes[1] === 0x50 ? new Blob([bytes], { type: 'image/png' }) : bmpFile(bytes);
  }
  // A BMP file from a bitmap without its file head (as DWG and DXF keep it).
  function bmpFile(dib) {
    const v = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
    const head = v.getUint32(0, true);
    const old = head === 12;
    const bits = old ? v.getUint16(10, true) : v.getUint16(14, true);
    const compression = old ? 0 : v.getUint32(16, true);
    const colours = (old ? 0 : v.getUint32(32, true)) || (bits <= 8 ? 1 << bits : 0);
    const masks = head === 40 && (compression === 3 || compression === 6) ? (compression === 3 ? 12 : 16) : 0;
    const file = new Uint8Array(14 + dib.length);
    const fv = new DataView(file.buffer);
    file[0] = 0x42; file[1] = 0x4D; // "BM"
    fv.setUint32(2, file.length, true);
    fv.setUint32(10, 14 + head + masks + colours * (old ? 3 : 4), true);
    file.set(dib, 14);
    return new Blob([file], { type: 'image/bmp' });
  }

  // A PDF's first pages as pictures (its scripts never run).
  async function pdfPagesOf(blob) {
    await loadScript(LIBS.pdfjs);
    const lib = window.pdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = LIBS.pdfjsWorker;
    const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false }).promise;
    try {
      const pages = [];
      for (let n = 1; n <= Math.min(pdf.numPages, FILE_PAGES_MAX); n++) {
        const page = await pdf.getPage(n);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, PREVIEW_SIDE / Math.max(size.width, size.height)) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        pages.push({ data: canvas.toDataURL('image/jpeg', 0.82), w: canvas.width, h: canvas.height });
        page.cleanup();
      }
      return { kind: 'pages', pages, total: pdf.numPages };
    } finally {
      pdf.destroy();
    }
  }

  // A text or code file's text (UTF-8, else Windows' Western), its first lines; null when it is
  // not text after all.
  async function textPreview(name, blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const head = bytes.subarray(0, 8192);
    if (head.includes(0)) return null;
    if (!TEXT_FILE.test(name)) {
      // A file of another kind: text only when it reads as such.
      let control = 0;
      for (const b of head) if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) control++;
      if (control > head.length / 100) return null;
    }
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { text = new TextDecoder('windows-1252').decode(bytes); }
    const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\s+$/, '').split('\n');
    if (!lines.join('').trim()) return { kind: 'note', text: 'The file is empty.' };
    const shown = lines.slice(0, FILE_LINES_MAX).join('\n');
    return { kind: 'text', text: shown, more: Math.max(0, lines.length - FILE_LINES_MAX), mono: !PROSE_FILE.test(name) && !NOT_STANDARD.test(shown) };
  }

  // A preview on the paper, from the cursor: pictures as large as they are (96 dpi; a drawing's
  // small preview twice that) up to the text's width and a page's height, framed; a PDF page by
  // page; text in a light box, in blue as the other answers.
  function paperFile(k, file) {
    if (!file) return;
    const { L, W, TOP, BOTTOM, GREY, BLUE } = PAPER;
    const { doc } = k;
    // label: a line over it, kept on its page.
    const picture = ({ data, w, h }, { drawing = false, full = false, label = '' } = {}) => {
      const over = label ? k.lh(9) + 1.2 : 0;
      let width = full ? W : Math.min(W, w * 25.4 / 96 * (drawing ? 2 : 1));
      let height = h * width / w;
      const most = BOTTOM - TOP - 6 - over;
      if (height > most) { height = most; width = w * height / h; }
      // A little smaller rather than a page left nearly empty under the question.
      const left = BOTTOM - k.y - over - 2;
      if (height > left && left >= height * 0.7) { height = left; width = w * height / h; }
      k.room(height + over + 2);
      if (label) { k.set(9, 'normal', GREY); k.put(label, L, k.y); k.y += over; }
      doc.addImage(data, 'JPEG', L, k.y, width, height);
      doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2); doc.rect(L, k.y, width, height);
      k.y += height + 4;
    };
    if (file.kind === 'image' || file.kind === 'drawing') picture(file, { drawing: file.kind === 'drawing' });
    else if (file.kind === 'pages') {
      file.pages.forEach((page, i) => picture(page, { full: true, label: file.total > 1 ? `Page ${i + 1} of ${file.total}` : '' }));
      const left = file.total - file.pages.length;
      if (left > 0) k.para(`${left} more ${left === 1 ? 'page' : 'pages'} in the file.`, { size: 9, style: 'italic', color: GREY });
    } else if (file.kind === 'text') {
      paperCode(k, file.text, { mono: file.mono, color: BLUE });
      if (file.more) k.para(`${NUMBER.format(file.more)} more ${file.more === 1 ? 'line' : 'lines'} in the file.`, { size: 9, style: 'italic', color: GREY });
    } else if (file.kind === 'note') k.para(file.text, { size: 9, style: 'italic', color: GREY });
  }

  // A name for a file or folder that every system takes.
  const fileSafe = text => String(text ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');

  // Each submission's folder in the ZIP: the student's name (with their ID no. when two share
  // it), or the exam code. Windows does not tell capitals apart in names, so exam codes such
  // as aAauC and AAauc (two students) get a number to stay apart.
  function zipFolders(subs) {
    const nameOf = s => fileSafe(s.exam_code || s.student_name || shownNo(s.student_no)) || 'Student';
    const same = new Map();
    subs.forEach(s => same.set(nameOf(s).toLowerCase(), (same.get(nameOf(s).toLowerCase()) || 0) + 1));
    const used = new Set(), folders = new Map();
    for (const s of subs) {
      let name = nameOf(s);
      if (!s.exam_code && same.get(name.toLowerCase()) > 1 && shownNo(s.student_no)) name = `${name} (${fileSafe(shownNo(s.student_no))})`;
      let folder = name;
      for (let k = 2; used.has(folder.toLowerCase()); k++) folder = `${name} (${k})`;
      used.add(folder.toLowerCase());
      folders.set(s.id, folder);
    }
    return folders;
  }

  // Submitted files: the files students uploaded, a folder each (their name, or the exam code),
  // only those who uploaded any; each file named by its question ("Q3 plan.dwg").
  async function exportSubmittedFiles(exam) {
    const subs = sortedSubmissions(exam, true).filter(s => s.source !== 'manual');
    // Numbered by each student's own questions (with pool items, they differ).
    const filesOf = sub => subQuestions(exam, sub).map((q, i) => (q.type === 'attachment' ? i + 1 : 0)).filter(Boolean)
      .map(n => ({ n, file: answerFile(sub, n) })).filter(f => f.file);
    const numberOf = (sub, n) => subQuestions(exam, sub).slice(0, n).filter(q => q.type !== 'text_only').length;
    const withFiles = subs.filter(sub => filesOf(sub).length);
    if (!withFiles.length) return toast('No files were uploaded');
    const count = withFiles.reduce((sum, sub) => sum + filesOf(sub).length, 0);
    try {
      toast(`Preparing ${countOf(count, 'file')}…`);
      await loadScript(LIBS.jszip);
      const zip = new window.JSZip();
      const failed = [];
      const folders = zipFolders(withFiles);
      for (const sub of withFiles) {
        const folder = zip.folder(folders.get(sub.id));
        for (const { n, file } of filesOf(sub)) {
          try { folder.file(`Q${numberOf(sub, n)} ${fileSafe(file.name) || 'file'}`, await downloadBlob(file.path)); }
          catch { failed.push(file.name); }
        }
      }
      saveBlob(await zip.generateAsync({ type: 'blob' }), `${examFile(exam, 'Submitted Files')}.zip`);
      if (failed.length) toast(`Exported, but ${failed.length} file${failed.length === 1 ? '' : 's'} could not be downloaded: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ', …' : ''}`, 'err');
      else toast('Submitted files exported', 'ok');
    } catch (error) {
      toast('Export failed: ' + error.message, 'err');
    }
  }

  // The grades list, for the university, as its own (EPOKA UNIVERSITY MIDTERM GRADES LIST): in
  // Times New Roman, to its measures in mm. The title; the facts, label : value (faculty,
  // department, semester, course, lecturer and the others, exam with its weight, date and time,
  // hall, the class average); Printed on, on the right; then everyone on the list (the exam codes
  // of an anonymous exam, else the names), numbered, with the grade's points (on the exam's base)
  // and value (its share of the weight), "-" for none; the table's head on the first page only.
  // Then how many, and each lecturer's name to sign under, on the right. No head or foot on the
  // pages.
  async function exportGradesPdf(exam) {
    const anonymous = signInOf(exam) === 'anonymous';
    const base = parseFloat(exam.base) || 100;
    const weight = parseFloat(exam.weight);
    const hasGrade = s => !!s?.grades && Number.isFinite(parseFloat(s.grades.totalScore));
    const onBase = s => {
      const total = parseFloat(s.grades.totalScore), max = parseFloat(s.grades.maxScore);
      return max > 0 ? total / max * base : total;
    };
    const shown = groupRows(exam).map(r => {
      const grade = hasGrade(r.sub) ? onBase(r.sub) : null;
      return { r, grade, partial: grade != null && r.sub.status !== 'graded' };
    });
    try {
      localTimes(); // asked while the click is fresh
      const info = courseInfo();
      const group = chosenGroupLabel(exam);
      const settings = paperSettings();
      const cover = paperCover(exam, settings, coverGroupOf(exam) || '');
      const lecturers = splitList(cover.lecturers);
      const two = n => n.toFixed(2);
      const graded = shown.filter(s => s.grade != null);
      const average = graded.length ? graded.reduce((sum, s) => sum + s.grade, 0) / graded.length : 0;
      const today = new Date(), pad = n => String(n).padStart(2, '0');
      const listed = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} & ${items[items.length - 1]}` : items[0] || '');
      const dates = String(cover.date || '').replace(/\b(\d{1,2})-(\d{1,2})-(\d{4})\b/g, '$1.$2.$3');
      const facts = [
        ['Faculty', settings.faculty],
        ['Department', String(settings.department || '').replace(/^department of\s+/i, '')],
        ['Semester', String(info.semester || '').replace(/\s*semester\b/i, '').replace(/[–—]/g, '-')],
        ['Course', String(cover.course || '').replace(/\s+[–—]\s+/, ' - ').toUpperCase()],
        ['Lecturer', lecturers[0]],
        ['Second Lecturer(s)', lecturers.slice(1).join(', ')],
        ['Exam', `${cover.title || examTitle(exam)}${Number.isFinite(weight) ? ` (${fmt(weight)}%)` : ''}`],
        ['Group', group],
        ['Date/Time', [dates, cover.time].filter(Boolean).join(' ')],
        ['Hall', listed(splitList(cover.hall))],
        ['Class Average', `${two(average)} / ${fmt(base)}`],
      ].filter(([, value]) => String(value || '').trim());
      const who = anonymous ? 'Student Exam Code' : 'Student\'s Name Surname';
      const rows = shown.map(({ r, grade, partial }, i) => {
        const name = anonymous ? r.code : r.student?.full_name || r.student?.email || '';
        const points = grade == null ? '-' : `${fmt(grade)}${partial ? ' *' : ''}`;
        return Number.isFinite(weight) ? [i + 1, name, points, grade == null ? '-' : two(grade / base * weight)] : [i + 1, name, points];
      });

      const doc = await newPdf();
      const font = await paperFont(doc, [...facts.map(f => f[1]), ...rows.map(r => r[1]), ...lecturers]);
      const set = (size, style = 'normal') => { doc.setFont(font, style); doc.setFontSize(size); doc.setTextColor(0, 0, 0); };
      const at = (text, x, y, options = {}) => doc.text(text, x, y, { baseline: 'alphabetic', ...options });
      const L = 11.73, R = 198.08;

      set(14.4, 'bold');
      at(`EPOKA UNIVERSITY ${(cover.title || examTitle(exam)).toUpperCase()} GRADES LIST`, 105, 14.71, { align: 'center' });
      set(7.2);
      facts.forEach(([label, value], i) => {
        at(label, 11.75, 22.12 + i * 3.81);
        at(`: ${doc.splitTextToSize(String(value), R - 52)[0]}`, 49.01, 22.12 + i * 3.81);
      });
      // Printed on: under the facts, by the table's right edge.
      const printedY = Math.max(64.04, 22.12 + (facts.length - 1) * 3.81 + 7.6);
      const date = `: ${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${today.getFullYear()}`;
      set(6.6); at(date, R, printedY, { align: 'right' });
      const dateWidth = doc.getTextWidth(date);
      set(6.6, 'italic'); at('Printed on', R - dateWidth, printedY, { align: 'right' });

      const valued = Number.isFinite(weight);
      const head = [
        [{ content: 'Nr.', rowSpan: 2, styles: { fontSize: 6.6 } }, { content: 'Student' }, { content: 'Grade', colSpan: valued ? 2 : 1 }],
        [who, `Points (${fmt(base)})`, ...(valued ? [`Value (${fmt(weight)}%)`] : [])],
      ];
      doc.autoTable({
        startY: printedY + 5.06,
        theme: 'grid',
        head,
        body: rows,
        showHead: 'firstPage',
        styles: { font, fontSize: 7.2, textColor: 0, lineColor: 0, lineWidth: 0.2, halign: 'center', valign: 'middle',
          minCellHeight: 6.98, cellPadding: { top: 0.6, bottom: 0.6, left: 1, right: 1 } },
        headStyles: { font, fontStyle: 'bold', fillColor: [232, 232, 232], textColor: 0, fontSize: 6.6, minCellHeight: 6.15 },
        columnStyles: { 0: { cellWidth: 9.3, halign: 'right' }, ...(valued ? { 2: { cellWidth: 27.85 }, 3: { cellWidth: 27.98 } } : { 2: { cellWidth: 55.83 } }) },
        margin: { left: L, right: 210 - R, top: 10.05, bottom: 13 },
        didParseCell: data => {
          if (data.section === 'head' && data.row.index === 0 && data.column.index > 0) data.cell.styles.fontSize = 7.2;
          if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'center';
        },
      });

      // How many, then each lecturer to sign, on the right.
      let y = doc.lastAutoTable.finalY + 6.8;
      const notes = [`Total number of students: ${shown.length}`, shown.some(s => s.partial) && '* Partly graded: the points given so far.'].filter(Boolean);
      const blocks = Math.max(1, lecturers.length);
      if (y + notes.length * 3 + 18.6 + blocks * 21.8 > 284) { doc.addPage(); y = 14; }
      set(6.6);
      notes.forEach(line => { at(line, 11.75, y); y += 3; });
      y += 18.64 - 3;
      const ORDINAL = ['Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
      (lecturers.length ? lecturers : ['']).forEach((name, i) => {
        if (y + 6 > 284) { doc.addPage(); y = 20; }
        const role = i ? `${ORDINAL[i - 1] || `${i + 1}th`} Lecturer` : 'Lecturer';
        set(9.6, 'bold'); at(`${role} ${name}`.trim(), 193.74, y, { align: 'right' });
        set(9.6, 'bolditalic'); at('(Signature)', 193.74, y + 5.08, { align: 'right' });
        y += 21.8;
      });
      doc.save(`${examFile(exam, 'Grades List')}.pdf`);
      const partial = shown.filter(s => s.partial).length;
      if (partial) toast(`${partial} partly graded: their grades count the points given so far (marked *)`);
    } catch (error) {
      toast('Export failed: ' + error.message, 'err');
    }
  }


  // ── The exam paper: the questions to print, in the university's exam form ──
  // As the form EU-FRM-010-002 (the university's Word file): a cover with the logo, the faculty
  // and department, the course and the exam, the student's exam code boxes (or name and student
  // ID), the date, time, hall and lecturer, the exam rules and Good luck; then the questions, each
  // page headed with the logo and the page header (the faculty, department and course), with the
  // form's code and the page number at its foot. True or false and multiple-choice questions in a
  // row make one question, in parts (I, II…), as on paper; a written question starts a page of its
  // own, the rest of it for the working. The answer key is the same paper with the answers marked
  // in blue. A pool item prints one student's draw (a variant).
  //
  // What the cover and the header say can be changed, as lecturers are of different faculties and
  // departments. Kept in this browser: for the course, the faculty, department, page header,
  // rules and form code (the faculty, department, rules and form code also carried to the next
  // course, as a lecturer's are mostly the same), and the course's name and lecturers when they
  // differ from the course's; for the exam, its name, and its date, time and hall (in turns, for
  // each group's sitting) when they differ from the exam's. What is not changed follows the exam.
  const PAPER_DEFAULTS = {
    faculty: '', department: '', header: '', course: '', lecturers: '',
    form: 'EU-FRM-010-002-EN Pub. Date: 19/11/2019 Upd: 02',
    rules: ['The invigilator has full authority, and you must follow all their instructions.',
      'Cheating or using unauthorised devices will result in zero points and disciplinary action.',
      'Write your Exam Code in blue pen only. If you have forgotten it, wait for the attendance sheet.',
      'Show all steps clearly when solving problems so we can follow your work.',
      'If you need a calculator you must wait until someone finishes their exam to borrow theirs.'].join('\n'),
    marks: 'percent', space: 'normal', newPage: true,
  };
  const PAPER_KEPT = ['faculty', 'department', 'header', 'course', 'lecturers', 'form', 'rules', 'marks', 'space', 'newPage'];
  const paperKey = () => `exam_paper:${String(EX.course || '').replace(/_(Fall|Spring|Summer)(\d{4})?$/, '')}`;
  const examCoverKey = exam => `exam_paper:exam:${exam.id}`;
  const readStore = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  const writeStore = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { } };
  function paperSettings() {
    return { ...PAPER_DEFAULTS, ...(readStore('exam_paper:last') || {}), ...(readStore(paperKey()) || {}) };
  }
  function savePaperSettings(settings) {
    writeStore(paperKey(), Object.fromEntries(PAPER_KEPT.map(key => [key, settings[key] ?? PAPER_DEFAULTS[key]])));
    writeStore('exam_paper:last', { faculty: settings.faculty, department: settings.department, form: settings.form, rules: settings.rules });
  }

  // A list typed on one line ("E-110, E-111", "A. Hoxha and B. Leka"): its items.
  const splitList = text => String(text ?? '').split(/\s*(?:[,;\n&]|\s\/\s|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);

  // The cover's facts as the exam has them: the course, the exam's name, date, time and hall, the
  // lecturers. In turns, a group's sitting's date, time and hall (group: its name), or every
  // sitting's ('' : all of them, joined).
  function autoCover(exam, group = '') {
    const info = courseInfo();
    const sittings = sittingsOf(exam);
    const own = group ? sittings.filter(s => s.group === group) : [];
    const times = own.length ? own : sittings.length ? sittings : [{ starts_at: exam.starts_at, hall: exam.hall }];
    const at = times.map(t => (t.starts_at ? new Date(t.starts_at) : null)).filter(d => d && !isNaN(d));
    const two = n => String(n).padStart(2, '0');
    const joined = list => [...new Set(list.map(s => String(s ?? '').trim()).filter(Boolean))].join(', ');
    return {
      course: info.code && info.title ? `${info.code} – ${info.title}` : info.name,
      title: examTitle(exam),
      date: joined(at.map(d => `${two(d.getDate())}-${two(d.getMonth() + 1)}-${d.getFullYear()}`)),
      time: settingsOf(exam).date_only ? '' : joined(at.map(d => `${two(d.getHours())}:${two(d.getMinutes())}`)),
      hall: joined(times.map(t => t.hall || exam.hall)),
      lecturers: info.lecturers.join(', '),
    };
  }

  // The cover as it prints: the exam's facts, with what was typed in their place. A date, time or
  // hall typed empty is left off the cover; an empty course, name or lecturers is the exam's.
  function paperCover(exam, settings = paperSettings(), group = '') {
    const auto = autoCover(exam, group);
    const saved = readStore(examCoverKey(exam)) || {};
    const at = saved.at?.[group || ''] || {};
    return {
      course: settings.course || auto.course, title: saved.title || auto.title,
      date: at.date ?? auto.date, time: at.time ?? auto.time, hall: at.hall ?? auto.hall,
      lecturers: settings.lecturers || auto.lecturers,
    };
  }
  // Keeps what was typed for the exam (group: the sitting; null: the name only).
  function saveCover(exam, group, values) {
    const auto = autoCover(exam, group || '');
    const saved = readStore(examCoverKey(exam)) || {};
    if (values.title !== undefined) saved.title = values.title && values.title !== auto.title ? values.title : undefined;
    if (group !== null) {
      const at = {};
      for (const key of ['date', 'time', 'hall']) if (values[key] !== undefined && values[key] !== auto[key]) at[key] = values[key];
      saved.at = { ...(saved.at || {}), [group]: at };
    }
    writeStore(examCoverKey(exam), saved);
  }
  // The sitting whose date, time and hall these exports' covers show: in turns, the group chosen
  // on the Grades page, else null (each student's own); without turns, '' (the exam's).
  const coverGroupOf = exam => (!sittingsOf(exam).length ? '' : chosenGroup(exam) && chosenGroup(exam) !== NO_GROUP ? chosenGroup(exam) : null);

  // The page header's lines (on the right of every page after the cover): as typed, else the
  // faculty, the department and the course.
  const autoHeader = (settings, course) => [settings.faculty, settings.department, course].map(s => String(s || '').trim()).filter(Boolean).join('\n');
  const paperHeaderLines = (settings, cover) => String(settings.header || autoHeader(settings, cover.course)).split('\n').map(s => s.trim()).filter(Boolean);
  // A cover label: plural with a list (dates and times only when each item has a number in it).
  function coverLabel(value, one, many, numbers = false) {
    const items = splitList(value);
    return items.length > 1 && (!numbers || items.every(s => /\d/.test(s))) ? many : one;
  }
  // The cover's facts: field, its name, its label (one, several), whether its items are numbers.
  const COVER_FACTS = [['date', 'Date', 'DATE', 'DATES', true], ['time', 'Time', 'TIME', 'TIMES', true],
    ['hall', 'Exam hall', 'EXAM HALL', 'EXAM HALLS'], ['lecturers', 'Lecturer', 'LECTURER', 'LECTURERS']];
  const LOGO_FILE = 'miscellaneous/epoka_logo_vertical.png';

  // The dialogs that print papers, in three tabs: the dialog's own (main: what to print and
  // how), the Cover and the Header and footer. The cover and a later page are drawn as they print,
  // each line where it prints and changed there (a click on it): the faculty, department, course,
  // exam, date, time, hall and lecturer, the labels turning plural with a list and dimmed when
  // left empty (left off); the page header, which follows the faculty, department and course
  // until it is typed in; the form code. group: the sitting whose date, time and hall to show;
  // null: each student's own (graded exams in turns), not asked. ending: the cover's last part
  // ('rules': the exam rules to type; 'grade'; 'submitted').
  function paperDialogHtml(exam, { group = '', ending = 'rules', main, mainLabel }) {
    const s = paperSettings();
    const cover = paperCover(exam, s, group || '');
    const logo = x(new URL(LOGO_FILE, window.TEACHING_CONFIG.appBaseUrl).href);
    const field = (key, value, cls, name) => `<input type="text" id="pf-${key}" class="ps-in ${cls}" value="${x(value)}" placeholder="${name}" aria-label="${name}" autocomplete="off" spellcheck="false">`;
    const fact = ([key, name, one, many, numbers]) => `<div class="ps-fact${String(cover[key] || '').trim() ? '' : ' is-empty'}" data-fact="${key}">
          <span class="ps-label" data-one="${one}" data-many="${many}"${numbers ? ' data-numbers' : ''}>${coverLabel(cover[key], one, many, numbers)}</span>
          ${field(key, cover[key], 'ps-value', name)}</div>`;
    const facts = group === null
      ? `<div class="ps-fact"><span class="ps-label">DATE, TIME AND EXAM HALL</span><span class="ps-fixed">The student's group's</span></div>${fact(COVER_FACTS[3])}`
      : COVER_FACTS.map(fact).join('');
    const student = signInOf(exam) === 'anonymous'
      ? `<span class="ps-label">STUDENT'S EXAM CODE</span><span class="ps-boxes" aria-hidden="true">${'<i></i>'.repeat(5)}</span>`
      : '<span class="ps-label">STUDENT\'S NAME SURNAME</span><span class="ps-line" aria-hidden="true"></span>';
    const endings = {
      rules: `<span class="ps-label">EXAM RULES</span>
          <textarea id="pf-rules" class="ps-in ps-rules" rows="${Math.max(3, String(s.rules || '').split('\n').length)}" placeholder="Exam rules" aria-label="Exam rules" title="A rule a line, numbered I, II, III… when printed" spellcheck="false">${x(s.rules)}</textarea>
          <span class="ps-good">GOOD LUCK!</span>`,
      grade: '<span class="ps-label">GRADE</span><span class="ps-note">The grade, points, time submitted and feedback</span>',
      submitted: '<span class="ps-note">The time submitted</span>',
    };
    return `
      <div class="seg-pick pf-tabs" role="tablist" aria-label="Settings" style="--n:3;--at:0">
        <button type="button" role="tab" aria-selected="true" data-pf-tab="main">${mainLabel}</button>
        <button type="button" role="tab" aria-selected="false" data-pf-tab="cover">Cover</button>
        <button type="button" role="tab" aria-selected="false" data-pf-tab="pages"><span class="pf-long">Header and footer</span><span class="pf-short">Header</span></button>
      </div>
      <section class="pf-panel" data-pf-panel="main">${main}</section>
      <section class="pf-panel" data-pf-panel="cover" hidden>
        <div class="paper-sheet">
          <img class="ps-logo" src="${logo}" alt="">
          ${field('faculty', s.faculty, 'ps-head', 'Faculty')}
          ${field('department', s.department, 'ps-head', 'Department')}
          <span class="ps-rule"></span>
          ${field('course', cover.course, 'ps-course', 'Course')}
          ${field('title', cover.title, 'ps-title', 'Exam')}
          ${student}
          ${facts}
          <span class="ps-rule"></span>
          ${endings[ending] || ''}
          <span class="ps-foot"><span class="ps-form-copy">${x(s.form)}</span></span>
        </div>
      </section>
      <section class="pf-panel" data-pf-panel="pages" hidden>
        <div class="paper-sheet is-page">
          <div class="ps-pagehead"><img class="ps-logo-sm" src="${logo}" alt="">
            <textarea id="pf-header" class="ps-in ps-header" rows="3" placeholder="Page header" aria-label="Page header" spellcheck="false" data-edited="${s.header ? '1' : ''}">${x(s.header || autoHeader(s, cover.course))}</textarea></div>
          <span class="ps-rule"></span>
          <span class="ps-q">QUESTION 1</span>
          <span class="ps-ghost" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="ps-rule"></span>
          <span class="ps-foot">${field('form', s.form, 'ps-form', 'Form code')}<span class="ps-page">p. 2</span></span>
        </div>
        <p class="pf-follow-note" data-pf-unfollowed ${s.header ? '' : 'hidden'}>
          <button type="button" class="pf-follow" data-pf-follow title="The faculty, department and course, as on the cover"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i>Header as on the cover</button></p>
      </section>`;
  }

  // A text box as tall as its lines (once it shows).
  const fitField = el => { if (el?.tagName !== 'TEXTAREA' || !el.offsetParent) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  // The tabs, and the page header's way back to following the cover. True when handled.
  function onPaperDialogClick(e, root, exam) {
    const tab = e.target.closest('[data-pf-tab]');
    if (tab) {
      const tabs = [...root.querySelectorAll('[data-pf-tab]')];
      tabs.forEach(t => t.setAttribute('aria-selected', String(t === tab)));
      root.querySelector('.pf-tabs').style.setProperty('--at', String(tabs.indexOf(tab)));
      root.querySelectorAll('[data-pf-panel]').forEach(p => { p.hidden = p.dataset.pfPanel !== tab.dataset.pfTab; });
      root.querySelectorAll('textarea.ps-in').forEach(fitField);
      return true;
    }
    if (e.target.closest('[data-pf-follow]')) {
      root.querySelector('#pf-header').dataset.edited = '';
      paperFormInput(root, exam, { target: root.querySelector('#pf-course') });
      return true;
    }
    return false;
  }

  // Typing on the paper: the labels follow (plural with a list, dimmed when empty), the page
  // header follows the cover until typed in, the cover shows the form code typed on the page.
  function paperFormInput(root, exam, e) {
    const id = e.target?.id || '';
    if (!id.startsWith('pf-')) return;
    const val = key => root.querySelector(`#pf-${key}`)?.value.trim() || '';
    const head = root.querySelector('#pf-header');
    if (head) {
      if (id === 'pf-header') head.dataset.edited = '1';
      else if (!head.dataset.edited) head.value = autoHeader({ faculty: val('faculty'), department: val('department') }, val('course'));
      root.querySelector('[data-pf-unfollowed]').hidden = !head.dataset.edited;
      fitField(head);
    }
    root.querySelectorAll('.ps-fact[data-fact]').forEach(fact => {
      const value = val(fact.dataset.fact), label = fact.querySelector('.ps-label');
      label.textContent = coverLabel(value, label.dataset.one, label.dataset.many, 'numbers' in label.dataset);
      fact.classList.toggle('is-empty', !value);
    });
    const copy = root.querySelector('.ps-form-copy');
    if (copy) copy.textContent = val('form');
    fitField(e.target);
  }
  const coverValues = root => Object.fromEntries(['title', 'date', 'time', 'hall'].map(key => [key, root.querySelector(`#pf-${key}`)?.value.trim()]));
  // Another group's paper chosen: its sitting's date, time and hall on the cover.
  function fillCoverFields(root, exam, group) {
    const cover = paperCover(exam, paperSettings(), group);
    for (const key of ['date', 'time', 'hall']) { const el = root.querySelector(`#pf-${key}`); if (el) el.value = cover[key]; }
    paperFormInput(root, exam, { target: root.querySelector('#pf-date') });
  }

  // What the paper says, kept (a value as the exam or the course has it is not kept: it follows
  // them), and the settings to print with. more: the dialog's own choices, kept with them.
  function savePaperForm(root, exam, group, more = {}) {
    const field = key => root.querySelector(`#pf-${key}`);
    const val = key => field(key)?.value.trim();
    const auto = autoCover(exam, group || '');
    const next = { ...paperSettings(), ...more };
    for (const key of ['faculty', 'department', 'form']) if (field(key)) next[key] = val(key);
    if (field('rules')) next.rules = field('rules').value;
    if (field('course')) next.course = val('course') && val('course') !== auto.course ? val('course') : '';
    if (field('lecturers')) next.lecturers = val('lecturers') && val('lecturers') !== auto.lecturers ? val('lecturers') : '';
    if (field('header')) {
      const lines = field('header').value.split('\n').map(s => s.trim()).filter(Boolean).join('\n');
      next.header = lines === autoHeader(next, next.course || auto.course) ? '' : lines;
    }
    savePaperSettings(next);
    if (field('title')) saveCover(exam, group, coverValues(root));
    return paperSettings();
  }

  // The exam paper: which (the paper or its key), then this paper's choices in rows (the group in
  // turns, how marks show, room for written answers); the cover and the header in their tabs.
  function openPaperDialog(exam, { key = false } = {}) {
    if (!exam || !questionCount(exam.questions)) return toast('This exam has no questions to print');
    const saved = paperSettings();
    const pool = hasPool(exam.questions);
    const sittings = sittingsOf(exam).length > 1 ? sittingsOf(exam) : [];
    const ov = overlay('exam-paper', { wide: false });
    ov.title(`Exam Paper: ${examTitle(exam)}`);
    const option = (value, label, current) => `<option value="${x(value)}" ${value === current ? 'selected' : ''}>${x(label)}</option>`;
    // How marks print, shown (on hover) with the first question's.
    const total = totalPoints(pool ? drawnQuestions(exam.questions, sampleDraws(exam.questions, 1)) : exam.questions || []) || 1;
    const first = (exam.questions || []).find(q => q.type !== 'text_only');
    const each = first ? questionMaxPoints(first) : 1;
    const marks = saved.marks === 'points' ? 'points' : 'percent';
    const written = saved.newPage ? 'page' : saved.space || 'normal';
    const shownGroup = chosenGroupLabel(exam);
    // A group's paper (in turns): its sitting's date, time and hall on the cover.
    const sittingOf = label => sittings.find(s => groupLabel(s.group) === label)?.group || '';
    let coverGroup = sittingOf(shownGroup);
    const main = `<div class="paper-rows">
        ${paperRow('Print', segPickHtml('paper-kind', [
          { value: 'paper', label: 'Exam paper', title: pool ? 'Blank, with each pool question\'s alternatives' : 'Blank, ready to print' },
          { value: 'key', label: 'Answer key', title: 'With the answers and notes, in blue' }], key ? 'key' : 'paper', 'Print'))}
        ${sittings.length ? paperRow('Group', `<select id="paper-group">${option('', 'Everyone', shownGroup)}${sittings.map(s => option(groupLabel(s.group), groupLabel(s.group), shownGroup)).join('')}</select>`,
          { id: 'paper-group', title: pool ? 'Everyone\'s paper lists each group\'s alternatives' : '' }) : ''}
        ${paperRow('Marks', segPickHtml('paper-marks', [
          { value: 'percent', label: 'Percentage', title: `Printed as /${fmt(each / total * 100)}% beside each question` },
          { value: 'points', label: 'Points', title: `Printed as /${fmt(each)} ${Number(each) === 1 ? 'point' : 'points'} beside each question` }], marks, 'Marks'))}
        ${paperRow('Answer space', segPickHtml('paper-written', [
          { value: 'page', label: 'Own page', title: 'Each written question on its own page' },
          { value: 'large', label: 'Large', title: 'Large space below each written question' },
          { value: 'normal', label: 'Medium', title: 'Space below each written question' },
          { value: 'none', label: 'None', title: 'No extra space' }], written, 'Answer space'),
          { title: 'Room to write below each written question: all but true or false and multiple choice' })}
      </div>`;
    ov.body.innerHTML = paperDialogHtml(exam, { group: coverGroup, ending: 'rules', main, mainLabel: 'Paper' });
    ov.foot.innerHTML = `<button type="button" class="btn-sm btn-secondary" data-close>Cancel</button>
      <button type="button" class="btn-sm btn-secondary" id="paper-open"><i class="fa-solid fa-up-right-from-square" aria-hidden="true"></i>Open</button>
      <button type="button" class="btn-sm" id="paper-go"><i class="fa-solid fa-file-arrow-down" aria-hidden="true"></i>Download</button>`;
    ov.body.onclick = e => {
      if (onPaperDialogClick(e, ov.body, exam)) return;
      onSegPick(e);
    };
    ov.body.onchange = e => {
      if (e.target.id === 'paper-group' && sittings.length) {
        saveCover(exam, coverGroup, coverValues(ov.body));
        coverGroup = sittingOf(e.target.value);
        fillCoverFields(ov.body, exam, coverGroup);
      }
    };
    ov.body.oninput = e => paperFormInput(ov.body, exam, e);
    // Open: in a new tab, to look at or print; Download: saved as a file.
    const run = async (btn, view) => {
      const seg = name => ov.body.querySelector(`[data-seg="${name}"]`).dataset.value;
      const room = seg('paper-written') || 'page';
      const settings = savePaperForm(ov.body, exam, coverGroup, {
        marks: seg('paper-marks'), newPage: room === 'page', space: room === 'page' ? saved.space || 'normal' : room,
      });
      // Kept: closing the dialog now loses nothing.
      window.Dialogs?.settle?.(ov.el);
      const opts = { ...settings, group: document.getElementById('paper-group')?.value.trim() ?? '' };
      const isKey = seg('paper-kind') === 'key';
      const face = btn.innerHTML;
      const buttons = [...ov.foot.querySelectorAll('button')];
      buttons.forEach(b => { b.disabled = true; });
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>Preparing…';
      try {
        const make = () => exportPaperPdf(examById(exam.id) || exam, opts, isKey);
        const name = fileTitle(examTitle(exam), opts.group, isKey ? 'Answer Key' : 'Paper');
        if (view) await openPdf(make, name);
        else (await make()).save(`${name}.pdf`);
      } catch (error) {
        toast(`${view ? 'Opening' : 'Export'} failed: ${error.message}`, 'err');
      } finally {
        buttons.forEach(b => { b.disabled = false; });
        btn.innerHTML = face;
      }
    };
    const open = document.getElementById('paper-open'), go = document.getElementById('paper-go');
    open.onclick = () => run(open, true);
    go.onclick = () => run(go, false);
    ov.open();
  }

  // A question image for the PDF: JPEG on white, with its size in pixels.
  const _paperImages = new Map();
  function paperImage(id) {
    const src = EX.images[id];
    if (!src) return Promise.resolve(null);
    if (!_paperImages.has(id)) _paperImages.set(id, new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0);
        resolve({ data: c.toDataURL('image/jpeg', 0.92), w: c.width, h: c.height });
      };
      img.onerror = () => resolve(null);
      img.src = src;
    }));
    return _paperImages.get(id);
  }

  // The PDFs are in Merriweather, the exam form's (below); where it lacks letters, in Times New
  // Roman, as before. The computer's own Times New Roman is embedded when the browser may read it (Chrome and Edge ask once, "Use fonts installed on
  // your computer"): it looks the same everywhere and has Greek and the maths signs. Otherwise,
  // the PDF's standard Times (which PDF readers show in Times New Roman) when the text has only
  // Western European letters; with others (σ, τ, ≤, √, ş, ğ, superscripts…), Tinos, made to
  // match Times New Roman letter for letter, loaded once from the font CDN.
  const NOT_STANDARD = /[^\u0000-ÿŒœŠšŸŽžƒˆ˜–—‘-‚“-„†-•…‰‹›€™]/;
  const TINOS = 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/tinos@0.4.2/';
  const TINOS_FILES = { normal: '400Regular/Tinos_400Regular.ttf', bold: '700Bold/Tinos_700Bold.ttf', italic: '400Regular_Italic/Tinos_400Regular_Italic.ttf' };
  const TIMES_NAMES = { normal: 'TimesNewRomanPSMT', bold: 'TimesNewRomanPS-BoldMT', italic: 'TimesNewRomanPS-ItalicMT', bolditalic: 'TimesNewRomanPS-BoldItalicMT' };
  const _fontData = {};
  const toBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };

  // The computer's Times New Roman ({ style: base64 }), or null: asked once a session, as soon as
  // an export starts (the browser asks while the click is fresh).
  let _localTimes = null;
  function localTimes() {
    return _localTimes || (_localTimes = (async () => {
      if (typeof window.queryLocalFonts !== 'function') return null;
      try {
        const status = await navigator.permissions?.query({ name: 'local-fonts' }).catch(() => null);
        if (status?.state === 'denied') return null;
        const fonts = await window.queryLocalFonts({ postscriptNames: Object.values(TIMES_NAMES) });
        const byName = new Map(fonts.map(f => [f.postscriptName, f]));
        if (!byName.has(TIMES_NAMES.normal)) return null;
        const data = {};
        for (const [style, name] of Object.entries(TIMES_NAMES)) {
          const font = byName.get(name);
          if (font) data[style] = toBase64(new Uint8Array(await (await font.blob()).arrayBuffer()));
        }
        return data;
      } catch {
        // Refused without asking (an Open's new tab took the click): the next export asks again.
        _localTimes = null;
        return null;
      }
    })());
  }

  // Registers a family's styles on the PDF, each under its own font name, which PDF readers list
  // (a style it lacks takes the regular one).
  const TINOS_NAMES = { normal: 'Tinos-Regular', bold: 'Tinos-Bold', italic: 'Tinos-Italic', bolditalic: 'Tinos-Bold' };
  function addFamily(doc, family, data, names) {
    for (const style of ['normal', 'bold', 'italic', 'bolditalic']) {
      const have = data[style] ? style : style === 'bolditalic' && data.bold ? 'bold' : 'normal';
      const name = style === have ? names[style] : `${names[have]}-${style}`;
      doc.addFileToVFS(name, data[have]);
      doc.addFont(name, family, style);
    }
  }
  // Whether a family registered on the PDF has every letter of the texts.
  function familyCovers(doc, family, texts) {
    const font = doc.internal.getFont(family, 'normal');
    const has = font?.metadata?.characterToGlyph?.bind(font.metadata);
    if (!has) return false;
    const chars = new Set(texts.join('').replace(/\s/g, ''));
    return [...chars].every(c => has(c.codePointAt(0)) > 0);
  }

  // The PDF's font for these texts: the family name to use with setFont.
  async function paperFont(doc, texts) {
    texts = texts.filter(t => typeof t === 'string' && t);
    const local = await localTimes();
    if (local) {
      addFamily(doc, 'TimesNewRoman', local, TIMES_NAMES);
      if (familyCovers(doc, 'TimesNewRoman', texts)) return 'TimesNewRoman';
    }
    if (!texts.some(t => NOT_STANDARD.test(t))) return 'times';
    try {
      for (const [style, file] of Object.entries(TINOS_FILES)) {
        if (_fontData[style]) continue;
        const response = await fetch(TINOS + file);
        if (!response.ok) throw new Error('font');
        _fontData[style] = toBase64(new Uint8Array(await response.arrayBuffer()));
      }
      addFamily(doc, 'Tinos', _fontData, TINOS_NAMES);
      return 'Tinos';
    } catch {
      return 'times';
    }
  }

  // Merriweather, as the university's Word form sets it: Black for headings and what is written
  // in, Regular for the rest, Light (and its italic) for each page's head and foot. Version 2:
  // its figures stand on the line as the form's do (version 1's on the CDN hang below it, old
  // style). Loaded once from the font CDN (its four styles, about 4 MB, kept for the session);
  // the PDF keeps only the letters it uses. Lacking a letter the form's own texts have (a name
  // with letters beyond Latin ones), the form is in Times New Roman instead; the same for the
  // questions and answers apart, which often have Greek (σ, τ, θ…) that Merriweather does not.
  const MERRI = 'https://cdn.jsdelivr.net/npm/@expo-google-fonts/merriweather@0.4.2/';
  const MERRI_FILES = { regular: '400Regular/Merriweather_400Regular.ttf', black: '900Black/Merriweather_900Black.ttf',
    light: '300Light/Merriweather_300Light.ttf', lightItalic: '300Light_Italic/Merriweather_300Light_Italic.ttf' };
  let _merri = null;
  function loadMerriweather() {
    return _merri || (_merri = (async () => {
      const files = await Promise.all(Object.entries(MERRI_FILES).map(async ([style, file]) => {
        const response = await fetch(MERRI + file);
        if (!response.ok) throw new Error('font');
        return [style, toBase64(new Uint8Array(await response.arrayBuffer()))];
      }));
      return Object.fromEntries(files);
    })().catch(() => { _merri = null; return null; }));
  }
  // The family's styles, each under its own font name (which PDF readers list): Merriweather
  // (Regular; bold, the Black; italic, the Light Italic) and MerriweatherLight for the head and foot.
  function addMerriweather(doc, data) {
    const add = (name, file, family, style) => { doc.addFileToVFS(name, data[file]); doc.addFont(name, family, style); };
    add('Merriweather-Regular', 'regular', 'Merriweather', 'normal');
    add('Merriweather-Black', 'black', 'Merriweather', 'bold');
    add('Merriweather-LightItalic', 'lightItalic', 'Merriweather', 'italic');
    add('Merriweather-Black-bolditalic', 'black', 'Merriweather', 'bolditalic');
    add('Merriweather-Light', 'light', 'MerriweatherLight', 'normal');
  }
  // The PDF's fonts: form (the cover, the heads and feet, headings), light (the page header and
  // the foot), body (questions and answers).
  async function paperFonts(doc, formTexts, bodyTexts) {
    const merri = await loadMerriweather();
    if (merri) addMerriweather(doc, merri);
    const fits = texts => !!merri && familyCovers(doc, 'Merriweather', texts.filter(t => typeof t === 'string' && t));
    const form = fits(formTexts), body = fits(bodyTexts);
    const times = form && body ? null : await paperFont(doc, [...(form ? [] : formTexts), ...(body ? [] : bodyTexts)]);
    return { form: form ? 'Merriweather' : times, light: form ? 'MerriweatherLight' : times, body: body ? 'Merriweather' : times };
  }

  // The university's logo (the Word form's, black as it prints it), on white for the PDF; null
  // when it cannot be had (the name is then written in letters).
  let _logo = null;
  function paperLogo() {
    return _logo || (_logo = (async () => {
      const response = await fetch(new URL(LOGO_FILE, window.TEACHING_CONFIG.appBaseUrl));
      if (!response.ok) throw new Error('logo');
      const bitmap = await createImageBitmap(await response.blob());
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, 0, 0);
      bitmap.close?.();
      return { data: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height };
    })().catch(() => { _logo = null; return null; }));
  }

  // Question text for paper: the marks gone, m^2^ as m², H~2~O as H₂O, list lines with bullets.
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎' };
  const scripted = (text, map, mark) => ([...text].every(c => map[c]) ? [...text].map(c => map[c]).join('') : `${mark}${text}`);
  function paperText(text) {
    // Maths and chemistry as plain characters first: x², √(x), H₂SO₄, [ 1 2; 3 4 ].
    return formatQuestionText.mathPlain(String(text ?? ''))
      .replace(/\^([^\s^]+)\^/g, (m, t) => scripted(t, SUP, '^'))
      .replace(/~([^\s~]+)~/g, (m, t) => scripted(t, SUB, '_'))
      .replace(/`([^`\n]+)`/g, '$1').replace(/\*\*\*|\*\*|__/g, '')
      .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, '$1$2')
      .replace(/^\s*[-•]\s+/gm, '•  ');
  }

  // ── The exam form's pages, shared by the exam paper, its answer key, graded exams and the grade
  // report ──
  // The university's Word form EU-FRM-010-002 to its measures: A4, margins of 12.7 mm, in mm from
  // the page's top left, the form's texts placed by their baselines as measured from it. The cover:
  // the logo, the faculty and department, an engraved rule; the course and the exam; the student's
  // boxes; the date, time, hall and lecturer, each label over its value; an engraved rule. Every
  // other page: the logo small on the left and the page header on the right, an engraved rule under
  // them and another over the foot (the form's code, the page number). And a kit of drawing helpers
  // from a cursor (k.y, the top of the next line): wrapped text, question headings, figures.
  const PAPER = { L: 12.7, R: 197.3, W: 184.6, TOP: 34.68, BOTTOM: 284, INK: [0, 0, 0], GREY: [90, 90, 90], BLUE: [16, 54, 160], GREEN: [16, 110, 62], RED: [176, 32, 32] };
  async function paperKit(doc, exam, opts, texts, imageIds = []) {
    const { L, R, W, TOP, BOTTOM, INK } = PAPER;
    const cover = opts.cover || paperCover(exam, opts, '');
    const headLines = paperHeaderLines(opts, cover);
    const formTexts = [opts.faculty, opts.department, ...headLines, ...Object.values(cover), opts.rules, opts.form, ...(opts.formTexts || [])];
    const [fonts, logo] = await Promise.all([paperFonts(doc, formTexts, texts), paperLogo()]);
    const images = new Map();
    await Promise.all([...new Set(imageIds)].map(async id => images.set(id, await paperImage(id))));
    const k = { doc, opts, cover, font: fonts.form, light: fonts.light, body: fonts.body, y: TOP, workPage: false, lastFigure: '' };
    const em = k.em = size => size * 0.3528;
    // A line's height: Word's 1.15 lines, of Merriweather's (taller) or of Times New Roman's.
    const lh = k.lh = (size, family = k.body) => em(size) * (family === 'Merriweather' ? 1.76 : 1.32);
    const set = k.set = (size, style = 'normal', color = INK, family = k.body) => { doc.setFont(family, style); doc.setFontSize(size); doc.setTextColor(...color); };
    const setForm = k.setForm = (size, style = 'normal', color = INK) => set(size, style, color, k.font);
    // put: from the text's top (the cursor's way); at: on a baseline (the form's measures).
    const put = k.put = (text, x, y, options = {}) => doc.text(text, x, y, { baseline: 'top', ...options });
    const at = k.at = (text, x, y, options = {}) => doc.text(text, x, y, { baseline: 'alphabetic', ...options });
    const center = { align: 'center' };
    // Lines one by one, so they sit level with what is beside them.
    k.putLines = (list, x, y, size) => list.forEach((line, i) => put(line, x, y + i * lh(size)));

    // A rule as the form's: engraved, 0.75 mm (black, grey, light grey).
    k.rule = (y, x0 = L, x1 = R) => {
      [[0, 0.26, 0], [0.26, 0.25, 96], [0.51, 0.24, 192]].forEach(([dy, h, shade]) => {
        doc.setFillColor(shade, shade, shade); doc.rect(x0, y + dy, x1 - x0, h, 'F');
      });
    };
    // The logo, w wide from its top left; without the picture, the name in letters.
    k.logo = (x, y, w) => {
      if (logo) return doc.addImage(logo.data, 'PNG', x, y, w, w * logo.h / logo.w, 'epoka-logo', 'FAST');
      setForm(w * 0.85, 'bold'); at('EPOKA', x + w / 2, y + w * 0.7, center);
      setForm(w * 0.3, 'normal'); at('UNIVERSITY', x + w / 2, y + w * 0.9, center);
    };
    // A cover's head (and the grade report's): the logo, the faculty and department in capitals,
    // an engraved rule. Returns where the rule is.
    setForm(11, 'bold');
    const heads = [opts.faculty, opts.department].map(s => String(s || '').trim()).filter(Boolean).flatMap(s => doc.splitTextToSize(s.toUpperCase(), W - 10));
    k.formHead = (draw = true) => {
      const rule = heads.length ? 51.74 + (heads.length - 1) * 6.86 + 9.09 : 49.5;
      if (!draw) return rule;
      k.logo(105 - 26.11 / 2, 16.36, 26.11);
      setForm(11, 'bold');
      heads.forEach((line, i) => at(line, 105, 51.74 + i * 6.86, center));
      k.rule(rule, L - 0.53, R + 0.56);
      return rule;
    };
    // Every other page's head: the logo on the left; the page header on the right, centred on it
    // (a line too wide in smaller letters); the rule.
    k.header = () => {
      k.logo(14.6, 13.49, 14.02);
      const n = headLines.length, pitch = n > 3 ? Math.min(5.12, 15.5 / (n - 1)) : 5.12;
      headLines.forEach((line, i) => {
        set(9.5, 'normal', INK, k.light);
        const room = 195.85 - 34, wide = doc.getTextWidth(line);
        if (wide > room) set(Math.max(6.5, 9.5 * room / wide), 'normal', INK, k.light);
        at(line, 195.85, 21.93 + (i - (n - 1) / 2) * pitch, { align: 'right' });
      });
      k.rule(29.72);
    };
    // A line under text put at (x, y): how a right answer is told apart without colour.
    k.underline = (x, y, width, size, color = INK) => {
      doc.setDrawColor(...color); doc.setLineWidth(0.3);
      doc.line(x, y + em(size) * 1.135, x + width, y + em(size) * 1.135);
    };
    k.newPage = () => { doc.addPage(); k.header(); k.y = TOP; k.workPage = false; k.lastFigure = ''; };
    k.room = h => { if (k.y + h > BOTTOM) k.newPage(); };
    // Wrapped text from the cursor, page by page.
    k.para = (text, { x = L, width = W, size = 10, style = 'normal', color = INK, gap = 1, keep = 0 } = {}) => {
      set(size, style, color);
      const lines = doc.splitTextToSize(String(text ?? ''), width);
      k.room(Math.min(lines.length, 2) * lh(size) + keep);
      for (const line of lines) {
        k.room(lh(size));
        set(size, style, color);
        put(line, x, k.y);
        k.y += lh(size);
      }
      k.y += gap;
    };
    // A question's head, as the form's: QUESTION 1 on the left, its marks on the right, in Black.
    k.heading = (left, right, size = 10, color = INK) => {
      const h = lh(size, k.font);
      k.room(h + lh(10) * 2);
      setForm(size, 'bold');
      put(left, L, k.y);
      if (right) { setForm(size, 'bold', color); put(right, R, k.y, { align: 'right' }); }
      k.y += h;
    };
    k.ring = (cx, cy, rx, color = PAPER.BLUE, ry = em(10) * 0.8) => { doc.setDrawColor(...color); doc.setLineWidth(0.45); doc.ellipse(cx, cy, rx, ry, 'S'); };
    // A question's images; a figure the question before showed too is not printed again.
    k.figures = q => {
      const ids = imageIdsOf([q]);
      const key = ids.join(',');
      if (key && key === k.lastFigure) return;
      k.lastFigure = key;
      // As on screen, one size for each shape: a wide figure across the page, any other 80mm
      // wide; none taller than 100mm.
      for (const id of ids) {
        const img = images.get(id);
        if (!img) continue;
        let w = img.w / img.h >= 1.6 ? W : 80, h = img.h * w / img.w;
        if (h > 100) { h = 100; w = img.w * h / img.h; }
        k.room(h + 3);
        doc.addImage(img.data, 'JPEG', L + (W - w) / 2, k.y, w, h);
        k.y += h + 4;
      }
    };
    // Text in the form's letters spaced cs mm apart, in lines of a width; a line drawn justified
    // (its words spread to the width) or as it is (a paragraph's last). A line a little too long
    // keeps its words with the letters closer (to a third of cs), as Word's kerning lets it.
    const spaced = (s, cs) => doc.getTextWidth(s) + cs * s.length;
    k.spacedLines = (text, width, size, cs, style = 'bold') => {
      setForm(size, style);
      const lines = [];
      let line = '';
      for (const word of String(text).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && spaced(next, cs / 3) > width) { lines.push(line); line = word; } else line = next;
      }
      if (line) lines.push(line);
      return lines;
    };
    k.justify = (line, x, y, width, size, cs, spread, style = 'bold') => {
      setForm(size, style);
      if (spaced(line, cs) > width) cs = Math.max(0, (width - doc.getTextWidth(line)) / line.length);
      const words = line.split(' ');
      if (!spread || words.length < 2) return at(line, x, y, { charSpace: cs });
      const gap = (width - words.reduce((sum, w) => sum + spaced(w, cs), 0)) / (words.length - 1);
      let cx = x;
      for (const w of words) { at(w, cx, y, { charSpace: cs }); cx += spaced(w, cs) + gap; }
    };

    // The cover, on the current page, to the form's measures. student: { code } (by exam code: in
    // the boxes) or { name } (by name: on the line), written in blue; with none, left to fill in.
    // c: what it says (the course, the exam, the date, time, hall and lecturers). reserve: the room
    // the page needs under the second rule (the rules, the grade): what does not fit (the name and
    // student ID boxes, a long list of lecturers) closes the gaps up rather than pushing the rest
    // off the page. Returns where the second rule is.
    const codeBoxes = Math.max(5, ...EX.data.codes.map(code => String(code).length).filter(n => n <= 10));
    k.cover = ({ key = false, student = null, cover: c = cover, reserve = 0 } = {}) => {
      const anonymous = signInOf(exam) === 'anonymous';
      const wrap = (text, size) => { setForm(size, 'bold'); return doc.splitTextToSize(String(text), W - 16); };
      const course = c.course ? wrap(c.course.toUpperCase(), 11) : [];
      const title = c.title ? wrap(c.title.toUpperCase(), 16) : [];
      // Several dates or times (each with a number), halls or lecturers: the label says so.
      const facts = COVER_FACTS.filter(([key]) => String(c[key] || '').trim())
        .map(([key, , one, many, numbers]) => [coverLabel(c[key], one, many, numbers), wrap(String(c[key]).trim().toUpperCase(), 11)]);
      // The boxes: thin lines, an engraved edge along the foot and the right; what is written
      // in, a letter a box.
      const BW = 12.1, BH = 15.05;
      const boxes = (count, top, fill, draw) => {
        count = Math.max(count, String(fill).length);
        if (draw) {
          const left = 105 - count * BW / 2, right = left + count * BW;
          doc.setDrawColor(...INK); doc.setLineWidth(0.18);
          for (let i = 0; i < count; i++) doc.rect(left + i * BW, top, BW, BH);
          doc.setFillColor(0, 0, 0); doc.rect(left, top + BH - 0.1, count * BW, 0.3, 'F');
          doc.setFillColor(96, 96, 96); doc.rect(left, top + BH + 0.2, count * BW + 0.6, 0.55, 'F'); doc.rect(right, top, 0.6, BH + 0.2, 'F');
          doc.setFillColor(192, 192, 192); doc.rect(left, top + BH + 0.75, count * BW + 0.9, 0.25, 'F'); doc.rect(right + 0.6, top, 0.3, BH + 0.75, 'F');
          setForm(15, 'bold', PAPER.BLUE);
          [...String(fill)].forEach((ch, i) => at(ch, left + i * BW + BW / 2, top + BH / 2 + em(15) * 0.36, center));
        }
        return top + BH;
      };
      const run = (f, draw) => {
        const gap = (most, least) => least + (most - least) * f;
        let y = k.formHead(draw) + 12.84;
        if (draw) { setForm(11, 'bold'); course.forEach((line, i) => at(line, 105, y + i * 6.86, center)); }
        y += Math.max(0, course.length - 1) * 6.86;
        if (title.length) {
          y += 8.97;
          if (draw) { setForm(16, 'bold'); title.forEach((line, i) => at(line, 105, y + i * 9.98, center)); }
          y += (title.length - 1) * 9.98;
        }
        y += gap(17.83, 11);
        const label = text => { if (draw) { setForm(11, 'normal'); at(text, 105, y, center); } };
        // By exam code: its boxes; by name: a line to write it on.
        if (anonymous) {
          label("STUDENT'S EXAM CODE");
          y = boxes(codeBoxes, y + 2.08, student?.code || '', draw);
        } else {
          label("STUDENT'S NAME SURNAME");
          if (draw) {
            doc.setDrawColor(...INK); doc.setLineWidth(0.35); doc.line(50, y + 14.5, 160, y + 14.5);
            if (student?.name) { setForm(13, 'bold', PAPER.BLUE); at(doc.splitTextToSize(student.name, 106)[0], 105, y + 12.3, center); }
          }
          y += 14.5;
        }
        if (key) {
          y += gap(11.5, 8.5);
          if (draw) { setForm(15, 'bold', PAPER.BLUE); at('ANSWER KEY', 105, y, center); }
        }
        facts.forEach(([name, lines], i) => {
          y += i ? gap(15.74, 8.4) : gap(13.14, 8.4);
          if (draw) {
            setForm(11, 'normal'); at(name, 105, y, center);
            setForm(11, 'bold'); lines.forEach((line, n) => at(line, 105, y + 6.83 + n * 6.86, center));
          }
          y += 6.83 + (lines.length - 1) * 6.86;
        });
        const rule = y + gap(7.44, 5.4);
        if (draw) k.rule(rule, L - 0.53, R + 0.56);
        return rule;
      };
      const room = BOTTOM - reserve, most = run(1, false), least = run(0, false);
      return run(most <= room ? 1 : least >= room ? 0 : (room - least) / (most - least), true);
    };
    // Every page's foot: the form's code on the left; on the right what parts say (a cover's group,
    // the page within each student's pages). Over it an engraved rule, but on a cover, whose foot
    // is grey (as the form's first page).
    k.footers = (right = i => (i === 1 ? '' : `p. ${i}`), isCover = i => i === 1) => {
      const pages = doc.internal.getNumberOfPages();
      for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        const first = isCover(i), color = first ? [128, 128, 128] : INK;
        if (!first) k.rule(286.46);
        if (opts.form) { set(7, 'italic', color, k.font); at(opts.form, 14.02, 291.41); }
        const text = right(i);
        if (text) { set(7, 'normal', color, k.light); at(text, 195.88, 291.41, { align: 'right' }); }
      }
    };
    return k;
  }

  // The blank exam paper, or its key (the answers and notes in blue). A question from the pool
  // prints every question it can draw, as Alternative A, B…: a group's paper (in turns), its
  // group's share of them; each written alternative has its room to answer, as a question.
  async function exportPaperPdf(exam, opts, key) {
    localTimes(); // asked while the click is fresh
    const { L, R, TOP, GREY, BLUE } = PAPER;
    const items = exam.questions || [];
    const withPool = hasPool(items);
    if (withPool && !EX.pool) await loadPool();
    await Promise.all([loadImages(exam), withPool ? loadPoolImages() : null]);
    // In turns, a group's paper: its sitting's date, time and hall on the cover.
    const sittings = sittingsOf(exam), named = String(opts.group || '').trim().toLowerCase();
    const home = sittings.length > 1 ? sittings.findIndex(s => [s.group, `group ${s.group}`, groupLabel(s.group)].some(n => n.toLowerCase() === named)) : -1;
    // A pool item's alternatives, { q, group }. In turns, each group draws from its share, dealt as
    // exam_private.draw_pool deals it: a group's paper has its own; everyone's has every group's,
    // each under its group's name.
    const alternativesOf = item => {
      const candidates = poolCandidates(item);
      if (sittings.length < 2) return candidates.map(q => ({ q, group: '' }));
      const salt = EX.examId || '';
      const units = [...new Set(candidates.map(unitOf))].sort((a, b) => hashOf(`${salt}:${item.id}:${a}`) - hashOf(`${salt}:${item.id}:${b}`));
      const share = new Map(units.map((u, i) => [u, i % sittings.length]));
      if (home >= 0) return candidates.filter(q => share.get(unitOf(q)) === home).map(q => ({ q, group: '' }));
      return sittings.flatMap((s, i) => candidates.filter(q => share.get(unitOf(q)) === i).map(q => ({ q, group: s.group })));
    };
    const pools = new Map(items.filter(isPoolItem).map(item => [item.id, alternativesOf(item)]));
    const all = items.flatMap(q => (isPoolItem(q) ? (pools.get(q.id) || []).map(a => a.q) : [q]));
    const cover = paperCover(exam, opts, home >= 0 ? sittings[home].group : '');
    const doc = await newPdf();
    const k = await paperKit(doc, exam, { ...opts, cover },
      all.flatMap(q => [paperText(q.prompt), ...(q.options || []).map(paperText), ...(q.accepted_answers || []), key ? q.explanation : '', q.unit, q.content,
        q.type === 'fill_blanks' ? paperText(formatQuestionText.blanksPlain(q.template, i => blankAnswersOf(q)[i]?.[0] || '')) : '']),
      all.flatMap(q => imageIdsOf([q])));
    const { set, setForm, put, at, lh, para, heading, room } = k;
    const roman = n => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][n] || String(n + 1);
    const letter = n => (n >= 26 ? letter(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));

    // ── The cover; under its second rule, EXAM RULES and Good luck ──
    // The rules as the form has them: in Black, the letters a little apart, justified, numbered
    // I, II… in a column of their own.
    const rules = String(opts.rules || '').split('\n').map(r => r.trim()).filter(Boolean).map(paperText);
    const SIZE = 10, CS = 0.176, TX = L + 12.71, TW = R - TX;
    const ruleLines = rules.map(rule => k.spacedLines(rule, TW, SIZE, CS));
    const rulesHeight = rules.length ? 10.13 + 8.47 + ruleLines.reduce((sum, lines) => sum + (lines.length - 1) * 6.21, 0) + (rules.length - 1) * 6.93 : 0;
    const rule2 = k.cover({ key, cover, reserve: rulesHeight + 13.59 + 2.5 });
    let y = rule2 + 10.13;
    if (rules.length) {
      setForm(11, 'normal'); at('EXAM RULES', 105, y, { align: 'center' });
      y += 8.47;
      ruleLines.forEach((lines, i) => {
        if (i) y += 6.93;
        setForm(SIZE, 'bold'); at(`${roman(i)}.`, L + 5, y, { charSpace: CS });
        lines.forEach((line, j) => { if (j) y += 6.21; k.justify(line, TX, y, TW, SIZE, CS, j < lines.length - 1); });
      });
      y += 13.59;
    } else y = rule2 + 14;
    setForm(11, 'bold'); at('GOOD LUCK!', 105, Math.min(y, 281.6), { align: 'center' });

    // The marks: a pool item's count of questions, each worth its points.
    const total = items.reduce((sum, q) => sum + questionMaxPoints(q) * (isPoolItem(q) ? poolCount(q) : 1), 0) || 1;
    const marks = points => (opts.marks === 'points'
      ? `/${fmt(points)} ${Number(points) === 1 ? 'point' : 'points'}` : `/${fmt(points / total * 100)}%`);
    const notesOf = q => { if (key && q.explanation) para(`Notes: ${paperText(q.explanation)}`, { size: 9, style: 'italic', color: BLUE }); };

    // Written questions: those answered in writing, all but true or false and multiple choice
    // (circled). Each on a page of its own (the rest of it to work on), or the room chosen under
    // it: most for a written answer or a file, some for a calculation, none for a word.
    const circled = q => q.type === 'true_false' || q.type === 'multiple_select';
    const written = q => !circled(q) && q.type !== 'text_only' && !isPoolItem(q);
    const ROOM = { long_answer: [55, 95], code: [55, 95], attachment: [80, 130], numeric: [35, 60] };
    // A question's body: its text, figures and room to answer; the key's answers in blue.
    const body = q => {
      if (q.type === 'true_false') { paperTrueFalse(k, q, { circle: key ? q.answer : null }); return notesOf(q); }
      if (q.type === 'multiple_select') { paperChoice(k, q, { circle: key ? (q.correct_answers || []) : [] }); return notesOf(q); }
      const long = ['long_answer', 'code', 'attachment'].includes(q.type);
      para(paperText(q.prompt), { gap: 2 });
      k.figures(q);
      if (q.type === 'code' && q.content) paperCode(k, q.content);
      if (q.type === 'attachment' && q.allowed_types?.length) para(`To hand in as: ${q.allowed_types.join(', ')}`, { size: 8.5, style: 'italic', color: GREY });
      if (q.type === 'short_answer' || q.type === 'numeric') {
        paperAnswerLine(k, q, key ? (q.type === 'numeric' ? `${exact(q.answer)}${Number(q.tolerance) ? ` ± ${exact(q.tolerance)}` : ''}`
          : (q.accepted_answers || []).join('  or  ') || 'Graded by hand') : '');
      } else if (q.type === 'fill_blanks') {
        // The line with a gap for each blank; the answer key's with the answers in them.
        const answers = blankAnswersOf(q);
        para(paperText(formatQuestionText.blanksPlain(q.template, i => (key ? ` [${answers[i]?.[0] || '?'}] ` : ' ________ '))),
          { size: 10.5, gap: 3, ...(key ? { color: BLUE } : {}) });
      } else if (long && key) para(q.explanation ? `Answer key: ${paperText(q.explanation)}` : 'Graded by hand.', { size: 9.5, style: 'italic', color: BLUE, gap: 2 });
      if (!long) notesOf(q);
      if (opts.newPage) k.workPage = true;
      else k.y += (ROOM[q.type] || [0, 0])[opts.space === 'large' ? 1 : 0] * (opts.space === 'none' ? 0 : 1);
    };

    // ── The questions ──
    // True or false and multiple choice in a row: one question in parts; a pool item: its
    // alternatives; the rest one each. The key keeps the paper's pages, the working room too.
    const objective = circled;
    const blocks = [];
    let notes = [];
    for (let i = 0; i < items.length;) {
      const q = items[i];
      if (q.type === 'text_only') { notes.push(q); i++; continue; }
      if (isPoolItem(q)) {
        if (poolCount(q)) blocks.push({ pool: q, notes });
        i++;
      } else if (objective(q)) {
        let j = i;
        while (j < items.length && objective(items[j])) j++;
        const parts = [];
        items.slice(i, j).forEach(item => {
          const last = parts[parts.length - 1];
          if (last?.type === item.type) last.items.push(item); else parts.push({ type: item.type, items: [item] });
        });
        blocks.push({ parts, notes });
        i = j;
      } else {
        blocks.push({ q, notes });
        i++;
      }
      notes = [];
    }
    if (notes.length) blocks.push({ notes });

    k.newPage();
    let number = 0;
    // A written question (a pool question with written alternatives) starts a page, its notes with it.
    const ownPage = block => opts.newPage && (block.q ? written(block.q) : block.pool ? (pools.get(block.pool.id) || []).some(a => written(a.q)) : false);
    for (const block of blocks) {
      if (k.workPage || (ownPage(block) && k.y > TOP + 1)) k.newPage();
      for (const note of block.notes) {
        para(paperText(note.prompt), { gap: 2 });
        k.figures(note);
      }
      if (block.pool) {
        // QUESTION 3 (or QUESTIONS 3–4: as many as it draws), then each alternative (in turns,
        // with its group's name).
        const item = block.pool, count = poolCount(item), alternatives = pools.get(item.id) || [];
        const first = number + 1, given = count === 1 ? 'one' : NUMBER.format(count);
        number += count;
        heading(count > 1 ? `QUESTIONS ${first}–${number}` : `QUESTION ${first}`, `${marks(questionMaxPoints(item))}${count > 1 ? ' each' : ''}`);
        para(!alternatives.length ? 'The pool has no questions for this item.'
          : alternatives.some(a => a.group) ? `Each student is given ${given} of their group's alternatives.`
            : `Each student is given ${given} of these ${NUMBER.format(alternatives.length)} alternatives.`, { size: 8.5, style: 'italic', color: GREY, gap: 2.5 });
        alternatives.forEach(({ q: alt, group }, j) => {
          if (j && (k.workPage || (opts.newPage && written(alt) && k.y > TOP + 1))) k.newPage();
          room(lh(10) * 3);
          setForm(8.5, 'bold', GREY); put(`${group ? `${groupLabel(group).toUpperCase()} · ` : ''}ALTERNATIVE ${letter(j)}`, L, k.y, { charSpace: 0.25 });
          k.y += lh(8.5, k.font);
          body(alt);
          k.y += 2.5;
        });
        k.y += 2;
        continue;
      }
      if (block.parts) {
        const points = block.parts.reduce((sum, part) => sum + part.items.reduce((s, q) => s + questionMaxPoints(q), 0), 0);
        heading(`QUESTION ${++number}`, marks(points));
        for (const [p, part] of block.parts.entries()) {
          const many = part.items.length > 1;
          const ask = part.type === 'true_false' ? `State if the following statement${many ? 's are' : ' is'} TRUE or FALSE.` : 'Circle the correct answer.';
          room(lh(10) * 3);
          set(10, 'bold');
          put(`${block.parts.length > 1 ? `${roman(p)}. ` : ''}${ask}`, L, k.y);
          if (block.parts.length > 1) put(marks(part.items.reduce((s, q) => s + questionMaxPoints(q), 0)), R, k.y, { align: 'right' });
          k.y += lh(10) + 0.5;
          for (const [i, q] of part.items.entries()) {
            if (part.type === 'true_false') paperTrueFalse(k, q, { letter: many ? `${String.fromCharCode(97 + i)}.` : '', circle: key ? q.answer : null });
            else paperChoice(k, q, { circle: key ? (q.correct_answers || []) : [] });
            notesOf(q);
          }
          k.y += 2;
        }
        k.y += 2;
        continue;
      }
      const q = block.q;
      heading(`QUESTION ${++number}`, marks(questionMaxPoints(q)));
      body(q);
      k.y += 4;
    }
    k.footers();
    return doc;
  }

  // A true or false statement: TRUE | FALSE, then the statement; circle: the answer to ring
  // (true or false), right: the correct one, in bold, when it is not the ringed one.
  function paperTrueFalse(k, q, { letter = '', circle = null, right = null, ringColor = PAPER.BLUE } = {}) {
    const { L, R } = PAPER;
    const { doc, set, put, putLines, lh, em } = k;
    const S = 10, tx = L + 9;
    // Each word in its own place (as wide as when bold), the bar midway: a ring never crosses it.
    set(S, 'bold');
    const tw = doc.getTextWidth('TRUE'), fw = doc.getTextWidth('FALSE'), gap = 6.4, fx = tx + tw + gap, sx = fx + fw + 8;
    set(S, 'normal');
    const statement = doc.splitTextToSize(paperText(q.prompt), R - sx);
    k.room(statement.length * lh(S) + 2);
    if (letter) put(letter, L + 2, k.y);
    const word = (text, x, width, value) => {
      const strong = right === value && circle !== value;
      set(S, strong ? 'bold' : 'normal', right === value ? PAPER.GREEN : PAPER.INK);
      const w = doc.getTextWidth(text), at = x + (width - w) / 2;
      put(text, at, k.y);
      // The right one is underlined too, to be told apart in black and white.
      if (right === value) k.underline(at, k.y, w, S, PAPER.GREEN);
      if (circle === value) k.ring(x + width / 2, k.y + em(S) * 0.554, width / 2 + 1.7, ringColor);
    };
    word('TRUE', tx, tw, true);
    set(S, 'normal'); put('|', tx + tw + gap / 2 - doc.getTextWidth('|') / 2, k.y);
    word('FALSE', fx, fw, false);
    set(S, 'normal');
    putLines(statement, sx, k.y, S);
    k.y += statement.length * lh(S) + 1;
    k.figures(q);
  }

  // A multiple-choice question: its text, then the options in as many columns as fit; circle:
  // the options to ring (the answer key's, or the student's), right: those to set in bold green.
  // With Other, a last line to write on; other: what the student wrote there (ringed).
  function paperChoice(k, q, { circle = [], right = [], ringColor = PAPER.BLUE, keyStyle = true, other = null } = {}) {
    const { L, W } = PAPER;
    const { doc, set, put, putLines, lh, em } = k;
    const S = 10;
    k.para(paperText(q.prompt), { size: S, gap: 1, keep: lh(S) * 2 });
    k.figures(q);
    const options = (q.options || []).map((o, i) => ({ text: paperText(o), ringed: circle.includes(o), right: right.includes(o), i }));
    set(S, 'bold');
    const widest = Math.max(0, ...options.map(o => doc.getTextWidth(`${String.fromCharCode(97 + o.i)}) ${o.text}`)));
    const cols = widest + 6 <= W / 4 ? 4 : widest + 6 <= W / 2 ? 2 : 1;
    const colW = W / cols;
    for (let r = 0; r < options.length; r += cols) {
      const row = options.slice(r, r + cols);
      set(S, 'bold');
      const height = Math.max(...row.map(o => doc.splitTextToSize(o.text, colW - 10).length)) * lh(S);
      k.room(height + 1);
      row.forEach((o, c) => {
        const ox = L + 4 + c * colW;
        const letter = `${String.fromCharCode(97 + o.i)})`;
        const strong = (keyStyle && o.ringed) || o.right;
        set(S, strong ? 'bold' : 'normal', o.right ? PAPER.GREEN : keyStyle && o.ringed ? ringColor : PAPER.INK);
        put(letter, ox, k.y);
        const lines = doc.splitTextToSize(o.text, colW - 10);
        putLines(lines, ox + 6.5, k.y, S);
        // Underlined too, so the right answer shows in a black and white print.
        if (strong) lines.forEach((line, n) => k.underline(ox + 6.5, k.y + n * lh(S), doc.getTextWidth(line), S, o.right ? PAPER.GREEN : ringColor));
        if (o.ringed) k.ring(ox + doc.getTextWidth(letter) / 2, k.y + em(S) * 0.554, doc.getTextWidth(letter) / 2 + 1.8, ringColor);
      });
      k.y += height + 0.5;
    }
    if (q.allow_other) {
      k.room(lh(S) + 3);
      const ox = L + 4, letter = `${String.fromCharCode(97 + options.length)})`;
      set(S, other != null ? 'bold' : 'normal', other != null ? ringColor : PAPER.INK);
      put(letter, ox, k.y);
      set(S, 'normal');
      put('Other:', ox + 6.5, k.y);
      const lx = ox + 6.5 + doc.getTextWidth('Other: ') + 1;
      doc.setDrawColor(...PAPER.INK); doc.setLineWidth(0.3); doc.line(lx, k.y + em(S) * 1.1, L + W * 0.62, k.y + em(S) * 1.1);
      if (other != null) {
        k.ring(ox + doc.getTextWidth(letter) / 2, k.y + em(S) * 0.554, doc.getTextWidth(letter) / 2 + 1.8, ringColor);
        set(S, 'bold', ringColor);
        put(doc.splitTextToSize(paperText(other), L + W * 0.62 - lx - 2)[0] || '', lx + 1.5, k.y - 0.4);
      }
      k.y += lh(S) + 2;
    }
    k.y += 2;
  }

  // Answer: and its line (a numeric answer's unit after it), with what is written on it in blue.
  function paperAnswerLine(k, q, written = '', color = PAPER.BLUE) {
    const { L, INK } = PAPER;
    const { doc, set, put } = k;
    const S = 10;
    k.room(13);
    set(S, 'normal'); put('Answer:', L, k.y + 4);
    const x0 = L + doc.getTextWidth('Answer:') + 2.5;
    doc.setDrawColor(...INK); doc.setLineWidth(0.3); doc.line(x0, k.y + 9, x0 + 88, k.y + 9);
    if (q.type === 'numeric' && q.unit) put(paperText(q.unit), x0 + 91, k.y + 4);
    if (written) {
      set(S, 'bold', color);
      put(doc.splitTextToSize(paperText(written), 84)[0], x0 + 2, k.y + 3.6);
    }
    k.y += 14;
  }

  // Code, or a written answer, in a light box, page by page.
  function paperCode(k, text, { mono = true, color = PAPER.INK } = {}) {
    const { L, W } = PAPER;
    const { doc, set, put, em } = k;
    const size = mono ? 9 : 10, step = mono ? em(9) * 1.32 : em(10) * 1.55;
    set(size, 'normal', color);
    if (mono) doc.setFont('courier', 'normal');
    const lines = doc.splitTextToSize(String(text), W - 8);
    for (let i = 0; i < lines.length;) {
      k.room(step * 2 + 4);
      const fit = Math.max(1, Math.min(lines.length - i, Math.floor((PAPER.BOTTOM - k.y - 4) / step)));
      doc.setFillColor(244, 244, 244); doc.rect(L, k.y, W, fit * step + 4, 'F');
      set(size, 'normal', color);
      if (mono) doc.setFont('courier', 'normal');
      lines.slice(i, i + fit).forEach((line, j) => put(line, L + 4, k.y + 2 + j * step));
      k.y += fit * step + 6;
      i += fit;
    }
    k.y += 2;
  }

  // ── A graded exam, in the same form: the cover with the student written in and the grade,
  // then each question with the answer as given (rings and lines in blue), the right one in
  // green, the points awarded and the comment; the feedback at the end. ──
  function gradedTexts(exam, sub, notes = true) {
    const questions = subQuestions(exam, sub);
    return [sub.student_name, sub.exam_code, sub.grades?.feedback,
      ...questions.flatMap((q, i) => [paperText(q.prompt), ...(q.options || []).map(paperText), ...(q.accepted_answers || []), q.unit, notes ? paperText(q.explanation) : '',
        typeof sub.answers?.[`ans-${i + 1}`] === 'string' ? sub.answers[`ans-${i + 1}`] : '', sub.grades?.questionGrades?.[`q-${i + 1}`]?.comment,
        q.type === 'fill_blanks' ? paperText(formatQuestionText.blanksPlain(q.template, n => [blankValues(sub.answers?.[`ans-${i + 1}`])[n], blankAnswersOf(q)[n]?.[0]].join(' '))) : ''])];
  }

  // ungraded: the submission as handed in (the Submissions ZIP): the cover with when it came,
  // then the answers, without points, correct answers, comments or feedback. cover: what this
  // student's cover says (their sitting's date, time and hall, in turns).
  function writeGradedPaper(k, exam, sub, files = new Map(), { ungraded = false, cover } = {}) {
    const { W, BLUE, GREEN, GREY, RED } = PAPER;
    const { doc, set, setForm, at, lh, para, heading } = k;
    const questions = subQuestions(exam, sub);
    const grades = ungraded ? {} : sub.grades || {};
    const graded = Number.isFinite(parseFloat(grades.totalScore));
    const plainHtml = html => String(html).replace(/<br>/g, ' or ').replace(/<[^>]+>/g, '')
      .replace(/&[^;]+;/g, m => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }[m] || m));
    const submitted = sub.source === 'manual' ? 'No submission: the grade was entered by hand'
      : `Submitted ${formatWhen(sub.submitted_at)}${sub.late ? ', late' : ''}${sub.auto_submitted ? ', when time ran out' : ''}${sub.source === 'imported' ? ', from the backup file' : ''}`;
    const center = { align: 'center' };

    // ── The cover: the student written in, then the grade (ungraded: when it came) ──
    const lines = [
      graded && questions.length ? `${fmt(grades.totalScore)} of ${fmt(grades.maxScore)} points${sub.status !== 'graded' ? ', partly graded' : ''}` : '',
      submitted,
      grades.gradedAt ? `Graded${grades.gradedBy ? ` by ${grades.gradedBy}` : ''} on ${formatWhen(grades.gradedAt)}` : '',
    ].filter(Boolean);
    set(10, 'italic', BLUE);
    const feedback = grades.feedback ? doc.splitTextToSize(String(grades.feedback), W - 20) : [];
    // Under the second rule: GRADE, the grade and its lines, then the feedback when it fits (four
    // lines are made room for; a longer one goes after the questions).
    const reserve = ungraded ? 12 : 10.13 + 12.5 + 7.5 + lines.length * 5.4 + (feedback.length ? 11 + Math.min(feedback.length, 4) * lh(10) : 0);
    const student = sub.exam_code ? { code: sub.exam_code } : { name: sub.student_name, no: shownNo(sub.student_no) };
    let cy = k.cover({ student, cover, reserve }) + 10.13;
    let feedbackAtEnd = false;
    if (ungraded) {
      setForm(10, 'normal', GREY); at(submitted, 105, cy, center);
    } else {
      setForm(11, 'normal'); at('GRADE', 105, cy, center);
      cy += 12.5;
      setForm(graded ? 26 : 18, 'bold', graded ? BLUE : GREY); at(graded ? gradeOnBase(grades, exam.base) : 'Not graded', 105, cy, center);
      cy += 7.5;
      setForm(9.5, 'normal', GREY);
      lines.forEach(line => { at(line, 105, cy, center); cy += 5.4; });
      if (feedback.length) {
        cy += 4;
        setForm(11, 'normal'); at('FEEDBACK', 105, cy, center);
        cy += 7;
        if (cy + (feedback.length - 1) * lh(10) <= PAPER.BOTTOM) {
          set(10, 'italic', BLUE);
          feedback.forEach((line, i) => at(line, 105, cy + i * lh(10), center));
        } else {
          set(9.5, 'italic', GREY); at('After the questions.', 105, cy, center);
          feedbackAtEnd = true;
        }
      }
    }

    // ── The questions, one by one ──
    k.newPage();
    if (questions.some(q => q.type === 'multiple_select' || q.type === 'true_false')) {
      para(ungraded ? 'Ringed: the answer given.' : 'Ringed: the answer given. Underlined: the correct answer.', { size: 8.5, style: 'italic', color: GREY, gap: 2 });
    }
    let number = 0;
    questions.forEach((q, i) => {
      const n = i + 1;
      if (q.type === 'text_only') {
        if (q.prompt) para(paperText(q.prompt), { gap: 2 });
        k.figures(q);
        return;
      }
      number++;
      const g = grades.questionGrades?.[`q-${n}`] || {};
      const has = g.points !== '' && g.points != null;
      const max = questionMaxPoints(q);
      const status = has ? (Number(g.points) >= max ? GREEN : Number(g.points) <= 0 ? RED : BLUE) : GREY;
      // Ungraded: what it is worth, as on the exam paper.
      if (ungraded) heading(`QUESTION ${number}`, `/${fmt(max)} ${Number(max) === 1 ? 'point' : 'points'}`);
      else heading(`QUESTION ${number}`, has ? `${fmt(g.points)} / ${fmt(max)}` : `Not graded / ${fmt(max)}`, 10, status);
      const given = sub.answers?.[`ans-${n}`];
      const unsent = given === UNCONFIRMED;
      const empty = given == null || given === '' || isEmptyAnswer(given);
      if (q.type === 'true_false') {
        const answer = /^true$/i.test(given) ? true : /^false$/i.test(given) ? false : null;
        paperTrueFalse(k, q, { circle: answer, right: !ungraded && typeof q.answer === 'boolean' ? q.answer : null });
      } else if (q.type === 'multiple_select') {
        const written = otherAnswer(sub.answers, n) && typeof given === 'string' && given ? given : null;
        paperChoice(k, q, { circle: typeof given === 'string' && !written ? [given] : [], right: ungraded ? [] : q.correct_answers || [], keyStyle: false, other: written });
      } else {
        para(paperText(q.prompt), { gap: 2 });
        k.figures(q);
        if (q.type === 'short_answer' || q.type === 'numeric') paperAnswerLine(k, q, unsent || empty ? '' : String(given));
        else if (q.type === 'attachment') {
          const file = files.get(`${sub.id}:${n}`);
          para(fileAnswerText(sub, n, !!file && file.kind !== 'note') || 'No file uploaded', { size: 9.5, color: BLUE });
          paperFile(k, file);
        }
        else if (q.type === 'fill_blanks') {
          const values = blankValues(given);
          if (!unsent && !empty) para(paperText(formatQuestionText.blanksPlain(q.template, b => ` [${values[b]?.trim() || '  '}] `)), { color: BLUE });
        } else if (!unsent && !empty) paperCode(k, String(given), { mono: q.type === 'code', color: BLUE });
      }
      if (unsent) para(UNCONFIRMED_TEXT, { size: 9, style: 'italic', color: GREY });
      else if (empty && q.type !== 'attachment') para('No answer', { size: 9, style: 'italic', color: GREY });
      const key = ungraded || q.type === 'multiple_select' || q.type === 'true_false' ? null : answerKey(q);
      if (key && q.type === 'fill_blanks') {
        const answers = blankAnswersOf(q);
        para(`${key.label}: ${paperText(formatQuestionText.blanksPlain(q.template, b => ` [${answers[b]?.join(' or ') || '?'}] `))}`, { size: 9, color: GREEN });
      } else if (key) para(`${key.label}: ${plainHtml(key.html)}`, { size: 9, color: GREEN });
      if (!ungraded && q.explanation) para(`Notes: ${paperText(q.explanation)}`, { size: 9, style: 'italic', color: GREEN });
      if (g.comment) para(`Comment: ${g.comment}`, { size: 9.5, style: 'italic', color: BLUE });
      k.y += 4;
    });
    if (feedbackAtEnd) {
      heading('FEEDBACK');
      para(grades.feedback, { style: 'italic', color: BLUE });
    }
  }

  // Graded exams in the exam form: one PDF, each student's pages from a cover of their own,
  // numbered on their own (so each can be printed and filed apart). One submission: its PDF.
  // With the choice on the Grades page, pool questions as fixed since. blobs: the uploaded
  // files already downloaded (the ZIP's), by path; the others are downloaded here. ungraded:
  // the submissions as handed in, with the questions as the students had them.
  async function gradedPaperPdf(exam, subs, { blobs = null, ungraded = false } = {}) {
    localTimes(); // asked while the click is fresh
    const fixed = !ungraded && printFixed(exam) && hasPool(exam.questions);
    if (fixed && !EX.pool) await loadPool();
    if (fixed) await loadPoolImages();
    const pool = fixed ? poolById() : null;
    subs = fixed ? subs.map(sub => fixedSub(exam, sub, pool)) : subs;
    await loadImages(exam, subs);
    const files = await filePreviews(exam, subs, blobs);
    // Each cover: the date, time and hall of the student's sitting (in turns), else the exam's.
    const settings = paperSettings();
    const sittings = new Map(sittingsOf(exam).length ? rosterOf(exam).filter(r => r.sub).map(r => [r.sub.id, r.sitting || '']) : []);
    const covers = new Map(subs.map(sub => [sub.id, paperCover(exam, settings, sittings.get(sub.id) || '')]));
    const doc = await newPdf();
    const k = await paperKit(doc, exam, { ...settings, formTexts: [...[...covers.values()].flatMap(c => Object.values(c)), ...subs.flatMap(s => [s.student_name, s.exam_code])] },
      [...subs.flatMap(sub => gradedTexts(exam, sub, !ungraded)), ...[...files.values()].map(p => p?.text)],
      subs.flatMap(sub => subQuestions(exam, sub).flatMap(q => imageIdsOf([q]))));
    const parts = [];
    subs.forEach((sub, i) => {
      if (i) doc.addPage();
      k.lastFigure = '';
      const from = doc.internal.getNumberOfPages();
      writeGradedPaper(k, exam, sub, files, { ungraded, cover: covers.get(sub.id) });
      parts.push({ from, to: doc.internal.getNumberOfPages(), who: sub.exam_code || sub.student_name || '' });
    });
    k.footers(i => {
      const part = parts.find(p => i >= p.from && i <= p.to);
      if (!part) return '';
      return [part.who, i > part.from ? `p. ${i - part.from + 1}` : ''].filter(Boolean).join(', ');
    }, i => parts.some(p => p.from === i));
    return doc;
  }


  // ════════════════════════════════════════════════════════════════════════
  // Students tab
  // ════════════════════════════════════════════════════════════════════════

  // The class list as a grade book: a row per student with their grade in each of the course's
  // named exams and the weighted total, in a table that scrolls sideways. A student's name opens
  // their record: details to edit, and their grades in this and other courses. Exam codes are a
  // list of their own: they are never matched to students (anonymous exams). Add takes a paste
  // from EIS and recognises a class list or an exam's grade list (exam codes).
  let _pastedStudents = [];   // Parsed in the Add dialog, not saved yet
  let _pastedCodes = [];
  let _codesAdded = false;     // Pasted exam codes join the list, instead of replacing it
  const _selected = new Set(); // Selected student ids
  let _anchor = null;          // Where a Shift-click range starts
  const STUDENTS_PER_PAGE = 50;
  let _studentPage = 0;        // The page of the list on screen, from 0
  let _studentQuery = '';      // The search, lowercased
  let _codeQuery = '';         // The exam codes'
  let _bookSort = null;        // { key: 'name' | 'programme' | 'total' | an exam's id, dir }
  let _studentFocus = null;    // The student to show (back from their grading page)

  // What works for anyone who sees the list, also where it is view only.
  const FOR_VIEWERS = '#students-search, #codes-search, [data-st-view-btn], [data-st="csv"], [data-st="copy-codes"], [data-book-sort], [data-col-filter], [data-book-exam], [data-book-open], [data-st-group], [data-code-group]';

  async function loadStudentsSection({ keep = false } = {}) {
    const course = S.course, isArchive = S.isArchive;
    const body = document.getElementById('section-body');
    try {
      const [, book] = await Promise.all([loadCourse(course, isArchive),
        rpc('exam_gradebook', { p_sheet: course, p_archive: isArchive }).catch(() => [])]);
      EX.gradebook = book || [];
    } catch (error) {
      if (!isStale(course, isArchive, 'students')) sectionError(body, error);
      return;
    }
    if (isStale(course, isArchive, 'students')) return;
    // After a change made here, the searches and filters stay as they were.
    if (!keep) {
      _studentQuery = _codeQuery = '';
      FILTERED.students.clear();
    }
    // Back from a student's grading page: the page of the list they are on; else the first.
    const focus = _studentFocus;
    _studentFocus = null;
    const at = focus ? matchingStudents().findIndex(s => s.id === focus) : -1;
    _studentPage = at >= 0 ? Math.floor(at / STUDENTS_PER_PAGE) : 0;
    const ids = new Set(EX.data.students.map(s => s.id));
    [..._selected].forEach(id => { if (!ids.has(id)) _selected.delete(id); });
    renderStudents(body);
    finishSectionLoad(body);
    // After the view-only lock: anyone who sees the list can search it, page through it, open a
    // record and switch to the exam codes.
    renderStudentPage();
    body.querySelectorAll(FOR_VIEWERS).forEach(el => { el.disabled = false; });
    const back = focus && document.querySelector(`#student-rows tr[data-student-id="${CSS.escape(focus)}"]`);
    if (back) flashRow(back);
  }

  // The course's named exams, as the grade book's columns (anonymous ones are never matched).
  const bookExams = () => EX.data.exams.filter(e => signInOf(e) !== 'anonymous')
    .sort((a, b) => (Date.parse(a.starts_at) || Infinity) - (Date.parse(b.starts_at) || Infinity));
  let _bookIndex = { of: null, index: null }; // Made once for the grade book as loaded
  function bookIndex() {
    if (_bookIndex.of !== EX.gradebook || !_bookIndex.index) {
      _bookIndex = { of: EX.gradebook, index: new Map((EX.gradebook || []).filter(r => !r.exam_code).map(r => [`${r.exam_id}|${r.student_no}`, r])) };
    }
    return _bookIndex.index;
  }

  // A student's grade in an exam on its base, or how far it got.
  function bookEntry(index, exam, s) {
    const r = index.get(`${exam.id}|${studentKey(s)}`);
    // Another group's exam: not theirs (unless they took it, in that group then).
    if (!r && !takesExam(exam, s)) return { kind: 'other', group: examOnly(exam) };
    if (!r) return { kind: 'none' };
    const total = parseFloat(r.total), max = parseFloat(r.max), base = parseFloat(exam.base) || 100;
    if (r.status !== 'graded' || !Number.isFinite(total)) return { kind: r.source === 'manual' ? 'none' : 'pending' };
    return { kind: 'graded', grade: max > 0 ? total / max * base : total, base, manual: r.source === 'manual' };
  }

  // What the graded exams add up to: each grade's share of its weight. Another group's exam is
  // left out: it is not theirs to take.
  function bookTotal(index, exams, s) {
    let sum = 0, weight = 0;
    for (const exam of exams) {
      const w = parseFloat(exam.weight);
      if (!Number.isFinite(w) || w <= 0) continue;
      const entry = bookEntry(index, exam, s);
      if (entry.kind === 'other') continue;
      weight += w;
      if (entry.kind === 'graded') sum += entry.grade / entry.base * w;
    }
    return { sum, weight };
  }

  // What exams weigh together: each group's own paper of one assessment counts once (Quiz 1
  // for Group A and for Group B are one 10%).
  function examsWeight(exams) {
    const slots = new Map();
    for (const e of exams) {
      const w = parseFloat(e.weight);
      if (!Number.isFinite(w) || w <= 0) continue;
      // Without a Weights entry, by its name without the group ("Quiz 1 (Group A)": Quiz 1).
      const key = !examOnly(e) ? `id:${e.id}` : e.grading_key ? `key:${e.grading_key}`
        : `name:${(e.label || typeLabel(e.type)).replace(/\s*\([^()]*\)\s*$/, '').toLowerCase()}`;
      slots.set(key, Math.max(slots.get(key) || 0, w));
    }
    return [...slots.values()].reduce((sum, w) => sum + w, 0);
  }

  function renderStudents(body) {
    const { students, codes } = EX.data;
    const manage = canManage();
    // The group chosen is kept while it exists here: another course (or a list whose groups
    // changed) without it shows everyone, not an empty list with no chip to go back.
    if (_studentGroup && (_studentGroup === NO_GROUP ? !hasGroups() || !groupSize(NO_GROUP) : !courseGroups().includes(_studentGroup))) _studentGroup = '';
    const exams = bookExams();
    const anonymousExams = EX.data.exams.filter(e => signInOf(e) === 'anonymous');
    const view = EX.studentsView === 'codes' ? 'codes' : 'students';
    const weight = examsWeight(exams);
    // The bar as the Exams tab's: the way around on the left (students or exam codes, with how many),
    // the work on the right.
    body.innerHTML = `
      <div class="section-topbar" data-no-dirty>
        <div class="exam-nav" role="navigation" aria-label="Students">
          <div class="st-views" role="tablist" aria-label="Show" data-view="${view}">
            <button type="button" role="tab" data-st-view-btn="students" aria-selected="${view === 'students'}"><i class="fa-solid fa-users"></i>Students<span>${students.length}</span></button>
            <button type="button" role="tab" data-st-view-btn="codes" aria-selected="${view === 'codes'}"><i class="fa-solid fa-user-secret"></i>Exam Codes<span>${codes.length}</span></button>
          </div>
        </div>
        <div class="add-bar">
          <button type="button" class="btn-sm btn-secondary" data-st="csv" ${students.length ? '' : 'disabled'} title="The list with every grade, for Excel"><i class="fa-solid fa-file-csv"></i> Download</button>
          ${manage ? `<button type="button" class="btn-sm btn-secondary" data-st="groups" ${students.length || codes.length ? '' : 'disabled'} title="The students' groups, or the exam codes' on Exam Codes: for exams taken in turns, or a paper for one group"><i class="fa-solid fa-people-group"></i> Groups</button>` : ''}
          ${manage ? '<button type="button" class="btn-sm btn-green" data-st="add"><i class="fa-solid fa-plus"></i> Add</button>' : ''}
        </div>
      </div>
      ${archivedNote()}

      <section class="st-view" data-st-view="students" ${view === 'students' ? '' : 'hidden'} data-no-dirty>
        ${students.length ? `
        <div class="student-toolbar">
          <input type="search" class="classlist-search" id="students-search" placeholder="Search" aria-label="Search students" value="${x(_studentQuery)}">
          ${hasGroups() ? `<div class="roster-filters st-groups" id="st-groups" role="group" aria-label="Group">${groupChipsHtml()}</div>` : ''}
          <span class="student-selection" id="student-selection" aria-live="polite"></span>
          <button type="button" class="roster-bulk-clear" data-sel="clear" title="Clear the selection (Esc)" aria-label="Clear the selection" hidden><i class="fa-solid fa-xmark"></i></button>
          <button type="button" class="btn-sm btn-secondary" data-st="copy-emails" title="The emails of those ticked, or shown's To or Bcc"><i class="fa-regular fa-envelope"></i>Copy emails</button>
          ${manage ? `<span class="student-toolbar-actions">
            <button type="button" class="btn-sm btn-secondary" data-sel="group" disabled title="Put the selected in a group"><i class="fa-solid fa-people-group"></i>Group</button>
            <button type="button" class="btn-sm btn-secondary" data-sel="edit" disabled><i class="fa-solid fa-pen-to-square"></i>Programme</button>
            <button type="button" class="btn-sm btn-red" data-sel="delete" disabled><i class="fa-solid fa-trash"></i>Remove</button>
          </span>` : ''}
        </div>
        ${anonymousExams.length ? `<p class="form-hint st-anon-note"><i class="fa-solid fa-user-secret" aria-hidden="true"></i>
          <span>${anonymousExams.map(e => x(examTitle(e))).join(', ')} ${anonymousExams.length === 1 ? 'uses' : 'use'} exam codes: not in this list (see ${anonymousExams.length === 1 ? 'its' : 'their'} Grades).</span></p>` : ''}
        <div class="data-table-container gradebook-wrap">
          <table class="data-table gradebook">
            <thead><tr>
              <th class="select-cell gb-sticky gb-sticky-1"><input type="checkbox" id="students-check-all" aria-label="Select all students"></th>
            ${bookHeadCellsHtml(exams, weight)}
            </tr></thead>
            <tbody id="student-rows"></tbody>
          </table>
        </div>
        <nav class="student-pager" id="student-pager" aria-label="Students pages" hidden></nav>
        <p class="form-hint student-tip">A name opens the record, a grade its submission. Heads sort (third click: list order) and filter.</p>`
        : `<div class="empty-content">No students yet.${manage ? ' Add the class list from EIS with <strong>Add</strong>.' : ''}</div>`}
      </section>

      <section class="st-view" data-st-view="codes" ${view === 'codes' ? '' : 'hidden'} data-no-dirty>
        <p class="form-hint">For anonymous exams, as EIS lists them; new every semester.${manage ? ' To replace them, or add to them: <strong>Add</strong>, with the exam\'s grade list from EIS.' : ''}</p>
        ${codes.length ? `<div class="student-toolbar">
          <input type="search" class="classlist-search" id="codes-search" placeholder="Search" aria-label="Search exam codes" value="${x(_codeQuery)}">
          ${hasCodeGroups() ? `<div class="roster-filters st-groups st-code-groups" id="st-code-groups" role="group" aria-label="Group">${codeGroupChipsHtml()}</div>` : ''}
          <button type="button" class="btn-sm btn-secondary" data-st="copy-codes" title="Those shown, one a line"><i class="fa-regular fa-copy"></i>Copy exam codes</button>
          <span class="student-selection" id="codes-shown" aria-live="polite"></span></div>
          <p class="exam-muted" id="codes-none" hidden>No exam code matches.</p>` : ''}
        ${codes.length ? `<div class="code-grid" id="code-list">${codes.map((c, i) => `<span class="code-chip" data-code="${x(c)}"><span>${i + 1}.</span>${x(c)}${codeGroupOf(c)
          ? `<span class="code-chip-group" style="${groupStyle(codeGroupOf(c))}" title="${x(groupLabel(codeGroupOf(c)))}">${x(codeGroupOf(c))}</span>` : ''}${manage
          ? `<button type="button" class="code-edit" data-code-index="${i}" title="Edit ${x(c)}" aria-label="Edit exam code ${x(c)}"><i class="fa-solid fa-pen"></i></button>` : ''}</span>`).join('')}</div>`
          : '<div class="empty-content">No exam codes yet.</div>'}
      </section>`;
    body.onclick = onStudentsClick;
    body.onchange = body.oninput = body.onkeydown = body.onpaste = body.ondragover = body.ondragleave = body.ondrop = null;
    document.getElementById('students-search')?.addEventListener('input', filterStudents);
    document.getElementById('codes-search')?.addEventListener('input', e => { _codeQuery = e.target.value.trim(); showCodes(); });
    showCodes();
    const rows = document.getElementById('student-rows');
    if (rows) {
      rows.addEventListener('mousedown', e => { if (e.shiftKey && !e.target.closest('input, select')) e.preventDefault(); }); // no text selection
      rows.addEventListener('click', onStudentRowClick);
      rows.addEventListener('change', onGroupPick);
      document.getElementById('students-check-all').addEventListener('change', e => selectAll(e.target.checked));
      body.querySelector('.student-toolbar').addEventListener('click', onStudentToolbar);
      document.getElementById('student-pager').addEventListener('click', onStudentPager);
    }
  }

  // The grade book's heads: each sorts the list (# goes back to the class list's order).
  function bookHeadCellsHtml(exams, weight) {
    const sort = _bookSort, head = (key, label) => sortHeadHtml('data-book-sort', key, label, sort);
    return `<th class="gb-sticky gb-sticky-2 gb-name"${ariaSort(sort, 'name')}>${head('name', 'Student')}${filterHeadHtml('students', 'name', 'programme or note')}<span class="th-count" id="student-shown" aria-live="polite"></span></th>
              ${hasGroups() ? `<th class="gb-group"${ariaSort(sort, 'group')}>${head('group', 'Group')}</th>` : ''}
              ${exams.map(e => `<th class="gb-exam"${ariaSort(sort, e.id)} title="${x(examTitle(e))}${e.starts_at ? `, ${x(formatWhen(e.starts_at))}` : ''}">${head(e.id,
                `<span class="gb-exam-name">${x(examTitle(e))}</span><span class="gb-exam-weight">${e.weight != null ? `${fmt(e.weight)}%` : 'no weight'}</span>`)}${filterHeadHtml('students', e.id, examTitle(e))}<button type="button" class="gb-exam-open" data-book-open="${x(e.id)}" title="Its grades" aria-label="${x(examTitle(e))}: its grades"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></button></th>`).join('')}
              ${weight ? `<th class="gb-total"${ariaSort(sort, 'total')} title="The graded exams' share of their weights">${head('total', `Total<span class="gb-exam-weight">of ${fmt(weight)}%</span>`)}</th>` : ''}`;
  }

  // The heads again, as sorted now.
  function drawBookHeads(row) {
    const exams = bookExams();
    row.innerHTML = `<th class="select-cell gb-sticky gb-sticky-1"><input type="checkbox" id="students-check-all" aria-label="Select all students"></th>${bookHeadCellsHtml(exams, examsWeight(exams))}`;
    document.getElementById('students-check-all').addEventListener('change', e => selectAll(e.target.checked));
  }

  // The heads' filters: the Student column by programme and note, an exam's by how far its
  // grading got. (Groups have their chips above the list.)
  const BOOK_STATES = { graded: 'Graded', pending: 'To grade', none: 'No submission', other: 'For another group' };
  FILTERED.students = headFilters({
    lists: col => {
      if (col === 'name') return [{ id: 'programme', label: 'Programme', blank: 'No programme' }, { id: 'note', label: 'Note', blank: 'No note' }];
      const exam = examById(col);
      return exam ? [{ id: `exam:${col}`, label: examTitle(exam), order: Object.values(BOOK_STATES) }] : [];
    },
    values: (id, s) => {
      if (id === 'programme') return s.programme;
      if (id === 'note') return noteValues(s.note);
      const exam = examById(id.slice('exam:'.length));
      return exam ? BOOK_STATES[bookEntry(bookIndex(), exam, s).kind] : '';
    },
    rows: () => listedStudents(),
    redraw: () => { _studentPage = 0; renderStudentPage(); }, // the ticked stay ticked
  });

  const BOOK_SORTS = {
    name: s => (s.full_name || s.email || '').toLowerCase(),
    programme: s => (s.programme || '').toLowerCase() || null,
    group: s => s.group_name || null,
    total: s => bookTotal(bookIndex(), bookExams(), s).sum,
  };
  function sortStudents(list) {
    if (!_bookSort) return list;
    if (BOOK_SORTS[_bookSort.key]) return sortRows(list, _bookSort, BOOK_SORTS);
    const exam = examById(_bookSort.key), index = bookIndex();
    if (!exam) return list;
    return sortRows(list, _bookSort, { [_bookSort.key]: s => {
      const entry = bookEntry(index, exam, s);
      return entry.kind === 'graded' ? entry.grade / entry.base : entry.kind === 'pending' ? -1 : null;
    } });
  }

  function onStudentsClick(e) {
    if (S.section !== 'students') return;
    // Select all's cell, around the box, ticks it too.
    const allCell = !e.target.closest('input') && e.target.closest('th.select-cell');
    const allBox = allCell && allCell.querySelector('#students-check-all');
    if (allBox && !allBox.disabled) { allBox.checked = !allBox.checked; return selectAll(allBox.checked); }
    const sortBtn = e.target.closest('[data-book-sort]');
    if (sortBtn) {
      // A head sorts, again the other way, a third time back to the class list's order.
      const key = sortBtn.dataset.bookSort;
      const first = key === 'name' ? 1 : -1;
      _bookSort = _bookSort?.key === key && _bookSort.dir !== first ? null : nextSort(_bookSort, key);
      drawBookHeads(sortBtn.closest('tr'));
      _studentPage = 0;
      return renderStudentPage();
    }
    const cell = e.target.closest('[data-book-exam]');
    if (cell) return openGradingFromBook(cell.dataset.bookExam, cell.closest('tr[data-student-id]').dataset.studentId);
    const openExam = e.target.closest('[data-book-open]');
    if (openExam) return openExamGrades(openExam.dataset.bookOpen);
    const viewBtn = e.target.closest('[data-st-view-btn]');
    if (viewBtn) {
      EX.studentsView = viewBtn.dataset.stViewBtn;
      document.querySelectorAll('[data-st-view-btn]').forEach(b => b.setAttribute('aria-selected', String(b === viewBtn)));
      viewBtn.closest('.st-views').dataset.view = EX.studentsView;
      document.querySelectorAll('[data-st-view]').forEach(v => { v.hidden = v.dataset.stView !== EX.studentsView; });
      return;
    }
    const code = e.target.closest('[data-code-index]');
    if (code) return editCode(Number(code.dataset.codeIndex));
    const codeChip = e.target.closest('[data-code-group]');
    if (codeChip) {
      _codeGroup = codeChip.dataset.codeGroup;
      document.querySelectorAll('[data-code-group]').forEach(b => b.setAttribute('aria-pressed', String(b === codeChip)));
      return showCodes();
    }
    const chip = e.target.closest('[data-st-group]');
    if (chip) {
      _studentGroup = chip.dataset.stGroup;
      document.querySelectorAll('[data-st-group]').forEach(b => b.setAttribute('aria-pressed', String(b === chip)));
      _studentPage = 0;
      return renderStudentPage(); // the ticked stay ticked
    }
    const action = e.target.closest('[data-st]')?.dataset.st;
    if (action === 'add') return openAddDialog();
    if (action === 'csv') return downloadGradebook();
    if (action === 'groups') return openGroupsDialog(EX.studentsView === 'codes' || !EX.data.students.length ? 'codes' : 'students');
    if (action === 'copy-emails') return copyStudentEmails();
    if (action === 'copy-codes') return copyCodes(EX.data.codes.filter(codeShown));
  }

  // The exam codes of the group chosen that the search finds.
  const codeShown = c => inCodeGroup(c) && searchFinds(c, _codeQuery);
  function showCodes() {
    const chips = [...document.querySelectorAll('#code-list .code-chip')];
    if (!chips.length) return;
    chips.forEach(chip => { chip.hidden = !codeShown(chip.dataset.code); });
    const n = chips.filter(chip => !chip.hidden).length;
    document.getElementById('codes-none').hidden = n > 0;
    document.getElementById('codes-shown').textContent = n < chips.length ? `${NUMBER.format(n)} of ${NUMBER.format(chips.length)}` : '';
  }
  function copyCodes(codes, who = '') {
    if (!codes.length) return toast('No exam codes to copy here', '');
    navigator.clipboard.writeText(codes.join('\n')).then(() => toast(`Copied ${countOfKind('codes', codes.length)}${who ? ` (${who})` : ''}`, 'ok'), () => toast('Could not copy: your browser refused', 'err'));
  }

  // The emails of the students ticked, else of those shown (the group chosen, the search), one
  // after another with commas, for an email's To or Bcc.
  function copyStudentEmails() {
    const who = _selected.size ? 'ticked' : _studentGroup === NO_GROUP ? 'without a group' : _studentGroup ? groupLabel(_studentGroup) : '';
    return copyEmails(_selected.size ? selectedStudents() : matchingStudents(), who);
  }
  async function copyEmails(picked, who = '') {
    const emails = [...new Set(picked.map(s => s.email).filter(Boolean))];
    if (!emails.length) return toast('No emails to copy here', '');
    try {
      await navigator.clipboard.writeText(emails.join(', '));
      toast(`Copied ${emails.length} email${emails.length === 1 ? '' : 's'}${who ? ` (${who})` : ''}`, 'ok');
    } catch {
      toast('Could not copy: your browser refused', 'err');
    }
  }

  // ── The list, a page at a time ──
  const studentSearchText = s => [s.student_no, s.full_name, s.email, s.programme, s.note, s.group_name && groupLabel(s.group_name)].filter(Boolean).join(' ');
  const inStudentGroup = s => !_studentGroup || (_studentGroup === NO_GROUP ? !s.group_name : s.group_name === _studentGroup);
  // Those that the group and the search leave; then the heads' filters, sorted.
  const listedStudents = () => {
    // A group this course doesn't have (chosen in another course): everyone.
    if (_studentGroup && _studentGroup !== NO_GROUP && !courseGroups().includes(_studentGroup)) _studentGroup = '';
    return EX.data.students.filter(s => inStudentGroup(s) && searchFinds(studentSearchText(s), _studentQuery));
  };
  const matchingStudents = () => sortStudents(listedStudents().filter(s => FILTERED.students.test(s)));

  function renderStudentPage() {
    const rows = document.getElementById('student-rows');
    if (!rows) return;
    const list = matchingStudents();
    const pages = Math.max(1, Math.ceil(list.length / STUDENTS_PER_PAGE));
    _studentPage = Math.min(Math.max(_studentPage, 0), pages - 1);
    const start = _studentPage * STUDENTS_PER_PAGE;
    const shown = list.slice(start, start + STUDENTS_PER_PAGE);
    const exams = bookExams(), index = bookIndex();
    const weight = exams.some(e => parseFloat(e.weight) > 0);
    // Each student keeps their number in the whole list, also when searching.
    rows.innerHTML = shown.length ? shown.map(s => studentRowHtml(s, EX.data.students.indexOf(s), exams, index, weight)).join('')
      : `<tr class="student-none"><td class="table-message" colspan="${2 + exams.length + (weight ? 1 : 0) + (hasGroups() ? 1 : 0)}">${FILTERED.students.on() ? noMatchHtml('students') : _studentQuery ? `No students match “${x(_studentQuery)}”.` : 'Nobody in this group.'}</td></tr>`;
    const count = document.getElementById('student-shown'), all = EX.data.students.length;
    if (count) count.textContent = list.length < all ? `${NUMBER.format(list.length)} of ${NUMBER.format(all)}` : '';
    const pager = document.getElementById('student-pager');
    pager.hidden = pages < 2;
    pager.innerHTML = pages < 2 ? '' : `
      <span class="student-pager-range">${start + 1}–${start + shown.length} of ${list.length}</span>
      <span class="student-pager-pages">
        <button type="button" class="btn-sm btn-secondary pager-step" data-step="-1" aria-label="Previous page" ${_studentPage ? '' : 'disabled'}><i class="fa-solid fa-chevron-left"></i></button>
        ${pageNumbers(_studentPage, pages).map(p => p == null ? '<span class="pager-gap" aria-hidden="true">…</span>'
          : `<button type="button" class="pager-num" data-page="${p}" aria-label="Page ${p + 1}"${p === _studentPage ? ' aria-current="page"' : ''}>${p + 1}</button>`).join('')}
        <button type="button" class="btn-sm btn-secondary pager-step" data-step="1" aria-label="Next page" ${_studentPage < pages - 1 ? '' : 'disabled'}><i class="fa-solid fa-chevron-right"></i></button>
      </span>`;
    updateSelection();
  }

  // Seven places at most, so the buttons stay put: every page when they fit, else the first,
  // the last and those around the current one.
  function pageNumbers(current, count) {
    if (count <= 7) return [...Array(count).keys()];
    if (current < 4) return [0, 1, 2, 3, 4, null, count - 1];
    if (current > count - 5) return [0, null, count - 5, count - 4, count - 3, count - 2, count - 1];
    return [0, null, current - 1, current, current + 1, null, count - 1];
  }

  // The pager stays where it was on screen, though the last page may be shorter, and keeps
  // the keyboard focus.
  function onStudentPager(e) {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    const pager = e.currentTarget;
    const top = pager.getBoundingClientRect().top;
    _studentPage = btn.dataset.step ? _studentPage + Number(btn.dataset.step) : Number(btn.dataset.page);
    renderStudentPage();
    window.scrollBy(0, pager.getBoundingClientRect().top - top);
    const again = btn.dataset.step && pager.querySelector(`[data-step="${btn.dataset.step}"]:not(:disabled)`);
    (again || pager.querySelector('[aria-current="page"]'))?.focus({ preventScroll: true });
  }

  // A grade (or To grade) opens that submission on the grading page.
  function bookCellHtml(entry, exam) {
    if (entry.kind === 'other') return `<span class="gb-none gb-other" title="${x(`For ${groupLabel(entry.group)} only: not this student's`)}">n/a</span>`;
    if (entry.kind === 'none') return '<span class="gb-none" title="No submission">—</span>';
    const open = `type="button" class="gb-cell" data-book-exam="${x(exam.id)}"`;
    if (entry.kind === 'pending') return `<button ${open} title="Submitted, not graded yet: grade it"><span class="gb-pending">To grade</span></button>`;
    return `<button ${open} title="${entry.manual ? 'Entered without a submission. ' : ''}Open on the grading page"><span class="gb-grade${entry.manual ? ' is-manual' : ''}">${fmt(entry.grade)}</span></button>`;
  }

  function studentRowHtml(s, i, exams, index, withTotal) {
    const total = withTotal ? bookTotal(index, exams, s) : null;
    return `<tr data-student-id="${x(s.id)}">
      <td class="select-cell gb-sticky gb-sticky-1"><input type="checkbox" class="row-check" aria-label="Select ${x(s.full_name || s.student_no)}"></td>
      <td class="gb-sticky gb-sticky-2 gb-name"><span class="gb-who" title="${x([s.full_name, s.student_no, s.email].filter(Boolean).join(', '))}">
        <span class="gb-main"><button type="button" class="gb-open" data-open-student>${x(s.full_name || s.email)}</button>
        ${s.student_no || s.programme ? `<span class="gb-sub">${s.student_no ? `<span class="gb-id">${x(s.student_no)}</span>` : ''}${s.programme ? `<span class="gb-prog">${x(s.programme)}</span>` : ''}</span>` : ''}</span>
        ${s.note ? `<span class="gb-pills"><span class="badge exam-badge-flagnote" title="Note">${x(s.note)}</span></span>` : ''}</span></td>
      ${hasGroups() ? `<td class="gb-group">${canManage() ? groupPickHtml(s) : s.group_name ? `<span class="gb-group-name">${groupDot(s.group_name)}${x(groupLabel(s.group_name))}</span>` : ''}</td>` : ''}
      ${exams.map(e => `<td class="gb-exam">${bookCellHtml(bookEntry(index, e, s), e)}</td>`).join('')}
      ${total ? `<td class="gb-total"><strong>${fmt(total.sum)}</strong></td>` : ''}
    </tr>`;
  }

  // The list with every grade, for Excel (UTF-8, so names keep their letters).
  function downloadGradebook() {
    const exams = bookExams(), index = bookIndex();
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Student ID No.', 'Name', 'Email', 'Programme', 'Note', 'Group', ...exams.map(e => `${examTitle(e)}${e.weight != null ? ` (${fmt(e.weight)}%)` : ''}`), 'Total'];
    const rows = EX.data.students.map(s => {
      const grades = exams.map(e => { const entry = bookEntry(index, e, s); return entry.kind === 'graded' ? fmt(entry.grade) : ''; });
      return [s.student_no, s.full_name, s.email, s.programme, s.note, s.group_name || '', ...grades, fmt(bookTotal(index, exams, s).sum)];
    });
    const csv = '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${fileTitle('Students')}.csv`);
  }

  // ── Groups: the class split for exams taken in turns ──
  // A student is in one group of the course offering (A, B…), or none. An exam can then give each
  // group its own time (its settings), and nobody takes it with another group. Set here: a row's
  // Group, Group for the selected students, or Groups: split the class, copy another course's
  // groups (students not there get none), or remove them all.
  // Values that stand for "no group" and "a new group" in chips, tiles and menus. Plain text,
  // as they go in HTML attributes (a control character there comes back as "�"), starting with
  // "#", which a group's name can't (groupNameProblem).
  const NO_GROUP = NO_GROUP_OPTION;
  const PASTE_NEW = '#new'; // Groups, Paste a list: into a new group
  const byGroupName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  // How a group reads in lists, menus and sentences: a letter or number alone as "Group A",
  // "Group 2"; a name as it is ("Lab 1", "Morning"), never "Group Lab 1".
  function groupLabel(g) {
    const name = String(g ?? '').trim();
    return /^[\p{L}\p{N}]{1,3}$/u.test(name) ? `Group ${name}` : name;
  }
  // A group's colour, 1 to 6 (css/course-exams.css --group-N: blue, magenta, teal, violet, slate,
  // navy; never green, red, orange or yellow, which mean correct, wrong, notes and warnings): by
  // its own letter or number, so A, 1 and Lab 1 take the first, B, 2 and Lab 2 the second, G
  // starts again; another name by its place among the course's groups. The same group keeps its
  // colour everywhere.
  const GROUP_COLOURS = 6;
  function groupColour(g) {
    const name = String(g ?? '').trim();
    const letter = name.match(/(?:^|\s)([A-Za-z])$/), number = name.match(/(\d+)$/);
    let i = letter ? letter[1].toUpperCase().charCodeAt(0) - 65 : number ? Number(number[1]) - 1 : allGroups().indexOf(name);
    if (i < 0) i = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0); // not on the list: by its name
    return (i % GROUP_COLOURS) + 1;
  }
  const groupStyle = g => `--group-c: var(--group-${groupColour(g)})`;
  const groupDot = g => `<i class="group-dot" style="${groupStyle(g)}" aria-hidden="true"></i>`;
  // "Group A", "Group A and Group B", "Group A, Group B and Group C".
  const listText = items => (items.length <= 1 ? items[0] || '' : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
  // The ways Split names its groups.
  const GROUP_NAMINGS = {
    letters: { label: 'Lettered: Group A, Group B…', name: i => String.fromCharCode(65 + i) },
    numbers: { label: 'Numbered: Group 1, Group 2…', name: i => String(i + 1) },
    lab: { label: 'By lab: Lab 1, Lab 2…', name: i => `Lab ${i + 1}` },
  };
  // The naming the course's groups have now (Split offers it first).
  const namingOf = groups => (groups.some(g => /^lab\s*\d+$/i.test(g)) ? 'lab'
    : groups.length && groups.every(g => /^\d+$/.test(g)) ? 'numbers' : 'letters');
  const courseGroups = () => [...new Set((EX.data?.students || []).map(s => s.group_name || '').filter(Boolean))].sort(byGroupName);

  // A student's Programme and Group fields list what there is to choose from (js/suggest.js):
  // the site's study programmes with those this class already uses, and the course's groups.
  // Typing narrows the list; anything else typed is kept as it is (a new group, say).
  if (typeof SUGGEST_SOURCES !== 'undefined') {
    const narrowed = (input, entries) => {
      const q = input.value.trim().toLowerCase();
      // A field that holds one of them already offers them all, as a dropdown would: its own first.
      const held = entries.find(e => e.value.toLowerCase() === q);
      if (held) return [held, ...entries.filter(e => e !== held)].slice(0, 50);
      const found = entries.filter(e => !q || e.value.toLowerCase().includes(q) || (e.detail || '').toLowerCase().includes(q));
      return found.sort((a, b) => (b.value.toLowerCase().startsWith(q) - a.value.toLowerCase().startsWith(q))).slice(0, 50);
    };
    SUGGEST_SOURCES['student-programme'] = {
      items(input) {
        const known = new Map();
        for (const p of (typeof PROGRAMMES !== 'undefined' ? PROGRAMMES : [])) if (p.code && !p.archived) known.set(p.code, p.name || '');
        for (const st of EX.data?.students || []) if (st.programme && !known.has(st.programme)) known.set(st.programme, '');
        return narrowed(input, [...known].sort((a, b) => a[0].localeCompare(b[0])).map(([code, name]) => ({ value: code, label: code, detail: name })));
      },
    };
    SUGGEST_SOURCES['student-group'] = {
      items: input => narrowed(input, courseGroups().map(g => ({ value: g, label: g, icon: 'fa-solid fa-people-group' }))),
    };
  }
  const hasGroups = () => (EX.data?.students || []).some(s => s.group_name);
  let _studentGroup = '';      // The group shown ('' everyone, NO_GROUP those without)
  const groupSize = g => EX.data.students.filter(s => (g === NO_GROUP ? !s.group_name : s.group_name === g)).length;

  // Exam codes have groups too (2026-11-14), with the same names as the students' (one group, its
  // people named or by exam code): for anonymous exams in turns, or for one group's paper. An exam
  // code is the same person only within one semester, so groups are copied by exam code only from a
  // course of the same semester (exam_copy_code_groups).
  const codeGroupOf = code => EX.data?.code_groups?.[code] || '';
  const codeGroups = () => [...new Set((EX.data?.codes || []).map(codeGroupOf).filter(Boolean))].sort(byGroupName);
  const hasCodeGroups = () => (EX.data?.codes || []).some(codeGroupOf);
  const codeGroupSize = g => (EX.data?.codes || []).filter(c => (g === NO_GROUP ? !codeGroupOf(c) : codeGroupOf(c) === g)).length;
  // Every group name of the course, students' and exam codes'.
  const allGroups = () => [...new Set([...courseGroups(), ...codeGroups()])].sort(byGroupName);
  let _codeGroup = '';         // The exam codes' group shown ('' all, NO_GROUP those without)

  // Students or exam codes, for what works on either (the Groups dialog, an exam's groups).
  const GROUP_KINDS = {
    students: {
      items: () => EX.data.students, id: s => s.id, groupOf: s => s.group_name || '', name: s => s.full_name || s.email,
      groups: () => courseGroups(), size: g => groupSize(g), one: 'student', many: 'students', everyone: 'All students',
    },
    codes: {
      items: () => EX.data.codes, id: c => c, groupOf: c => codeGroupOf(c), name: c => c,
      groups: () => codeGroups(), size: g => codeGroupSize(g), one: 'exam code', many: 'exam codes', everyone: 'All exam codes',
    },
  };
  const examGroupKind = exam => (signInOf(exam) === 'anonymous' ? 'codes' : 'students');
  const countOfKind = (kind, n) => `${NUMBER.format(n)} ${n === 1 ? GROUP_KINDS[kind].one : GROUP_KINDS[kind].many}`;

  // Saves exam codes' groups ({exam code: group}, '' none) and shows them.
  async function setCodeGroups(map, message = '') {
    if (!requirePermission(canManage())) return false;
    try {
      await rpc('exam_set_code_groups', { p_sheet: EX.course, p_archive: EX.isArchive, p_groups: map });
    } catch (error) {
      toast(`Not saved: ${/not installed/i.test(error.message) ? 'exam codes\' groups need the latest supabase/exams/2-functions.sql' : error.message}`, 'err');
      return false;
    }
    const groups = { ...(EX.data.code_groups || {}) };
    Object.entries(map).forEach(([code, g]) => { if (g) groups[code] = g; else delete groups[code]; });
    EX.data.code_groups = groups;
    if (message) toast(message, 'ok');
    if (_codeGroup && _codeGroup !== NO_GROUP && !codeGroups().includes(_codeGroup)) _codeGroup = '';
    redrawStudents();
    return true;
  }
  const setGroupsOf = (kind, map, message) => (kind === 'codes' ? setCodeGroups(map, message) : setStudentGroups(map, message));

  // The exam codes named in a pasted text (one a line, or anywhere in EIS rows), as on the list.
  function codesInText(text) {
    const byLower = new Map((EX.data.codes || []).map(c => [c.toLowerCase(), c]));
    const found = new Set();
    for (const word of String(text || '').split(/[\s,;|]+/)) {
      const c = byLower.get(word.replace(/^[("'[]+|[)"'\].:]+$/g, '').toLowerCase());
      if (c) found.add(c);
    }
    return (EX.data.codes || []).filter(c => found.has(c));
  }

  function groupChipsHtml() {
    const chip = (value, label, count) => `<button type="button" data-st-group="${x(value)}" aria-pressed="${_studentGroup === value}">${value && value !== NO_GROUP ? groupDot(value) : ''}${x(label)}<span>${NUMBER.format(count)}</span></button>`;
    const none = groupSize(NO_GROUP);
    return chip('', 'All students', EX.data.students.length) + courseGroups().map(g => chip(g, groupLabel(g), groupSize(g))).join('') + (none ? chip(NO_GROUP, 'No group', none) : '');
  }

  // The exam codes' groups, as chips above them (the one shown pressed).
  const inCodeGroup = c => !_codeGroup || (_codeGroup === NO_GROUP ? !codeGroupOf(c) : codeGroupOf(c) === _codeGroup);
  function codeGroupChipsHtml() {
    if (_codeGroup && (_codeGroup === NO_GROUP ? !codeGroupSize(NO_GROUP) : !codeGroups().includes(_codeGroup))) _codeGroup = '';
    const chip = (value, label, count) => `<button type="button" data-code-group="${x(value)}" aria-pressed="${_codeGroup === value}">${value && value !== NO_GROUP ? groupDot(value) : ''}${x(label)}<span>${NUMBER.format(count)}</span></button>`;
    const none = codeGroupSize(NO_GROUP);
    return chip('', 'All exam codes', EX.data.codes.length) + codeGroups().map(g => chip(g, groupLabel(g), codeGroupSize(g))).join('') + (none ? chip(NO_GROUP, 'No group', none) : '');
  }

  function groupPickHtml(s) {
    return `<select class="gb-group-pick${s.group_name ? '' : ' is-none'}" data-group-of="${x(s.id)}" aria-label="Group of ${x(s.full_name || s.email)}"${s.group_name ? ` style="${groupStyle(s.group_name)}"` : ''}>
      <option value="" ${s.group_name ? '' : 'selected'}>No group</option>
      ${courseGroups().map(g => `<option value="${x(g)}" ${s.group_name === g ? 'selected' : ''}>${x(groupLabel(g))}</option>`).join('')}
      <option value="${NO_GROUP}">New group…</option></select>`;
  }

  // The next name, after the groups there are: B after A, 3 after 2, Lab 3 after Lab 2, else A;
  // never one the course has already.
  function nextGroupName(groups = courseGroups()) {
    const last = groups[groups.length - 1] || '';
    const n = last.match(/^(.*?)(\d+)$/);
    const letter = last.match(/^(.*?)([A-Ya-y])$/);
    let next = n ? `${n[1]}${Number(n[2]) + 1}` : letter ? `${letter[1]}${String.fromCharCode(letter[2].charCodeAt(0) + 1)}` : groups.length ? '' : 'A';
    while (next && groups.some(g => g.toLowerCase() === next.toLowerCase())) {
      const more = next.match(/^(.*?)(\d+)$/);
      next = more ? `${more[1]}${Number(more[2]) + 1}` : '';
    }
    return next;
  }

  // A name for a new group, or why it can't be: it must differ from the course's others (A and
  // a would read as one group to students).
  function groupNameProblem(name, groups = allGroups()) {
    if (!name) return 'Type the group\'s name';
    if (name.length > 40) return 'A group\'s name is 40 characters at most';
    if (name.startsWith('#')) return 'A group\'s name can\'t start with #';
    const same = groups.find(g => g.toLowerCase() === name.toLowerCase() && g !== name);
    return same ? `There is already ${groupLabel(same)}: use that name, or another` : '';
  }

  // A row's Group: saved at once.
  async function onGroupPick(e) {
    const select = e.target.closest?.('.gb-group-pick');
    if (!select) return;
    const student = EX.data.students.find(s => s.id === select.dataset.groupOf);
    if (!student) return;
    let group = select.value;
    if (group === NO_GROUP) {
      group = await askGroupName(nextGroupName());
      if (group == null) { select.value = student.group_name || ''; return; }
    }
    select.disabled = true;
    const ok = await setStudentGroups({ [student.id]: group });
    if (!ok && select.isConnected) { select.value = student.group_name || ''; select.disabled = false; }
  }

  // A new group's name, in a small dialog (null: cancelled). rename: the group renamed (its own
  // name, in other capitals too, is then fine).
  function askGroupName(suggested = '', { rename = null } = {}) {
    return new Promise(resolve => {
      const ov = overlay('group-name', { wide: false, onClose: async () => { resolve(null); return true; } });
      ov.title(rename ? `Rename ${groupLabel(rename)}` : 'New group');
      ov.body.innerHTML = `<div class="form-group"><label class="form-label" for="group-name-value">${rename ? 'New name' : 'Name'}</label>
        <input type="text" id="group-name-value" maxlength="40" autocomplete="off" value="${x(suggested)}"></div>
        <p class="form-hint" id="group-name-shows"></p>`;
      ov.foot.innerHTML = rename ? '<button class="btn-sm btn-green" type="button" id="group-name-ok"><i class="fa-solid fa-pen" style="margin-right:5px"></i>Rename</button>'
        : '<button class="btn-sm btn-green" type="button" id="group-name-ok"><i class="fa-solid fa-plus" style="margin-right:5px"></i>Create group</button>';
      // How students and the lists will read it.
      const input = () => document.getElementById('group-name-value');
      const shows = () => {
        const name = input().value.trim();
        document.getElementById('group-name-shows').textContent = name ? `Shown as “${groupLabel(name)}”. A letter or number alone reads as a group; a name stays as you type it.`
          : 'A letter or number alone reads as “Group A”, “Group 1”; a name, such as Lab 1, stays as you type it.';
      };
      const done = () => {
        const name = input().value.trim();
        const problem = groupNameProblem(name, rename ? allGroups().filter(g => g !== rename) : allGroups());
        if (problem) { toast(problem, 'err'); input().focus(); return; }
        ov.el._requestClose = null;
        ov.close();
        resolve(name);
      };
      document.getElementById('group-name-ok').onclick = done;
      ov.body.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); done(); } };
      input().oninput = shows;
      shows();
      ov.open();
      setTimeout(() => { const input = document.getElementById('group-name-value'); input.focus(); input.select(); }, 60);
    });
  }

  // A group renamed: its students and exam codes, and the exams that name it (each group's time,
  // moves, Taken by), on the server at once (exam_rename_group). Before that function is in the
  // database, the students alone, unless an exam or exam codes use the group.
  async function renameGroup(from, kind = 'students') {
    if (!requirePermission(canManage())) return false;
    const to = await askGroupName(from, { rename: from });
    if (to == null || to === from) return false;
    const n = GROUP_KINDS[kind].size(from);
    try {
      await rpc('exam_rename_group', { p_sheet: EX.course, p_archive: EX.isArchive, p_from: from, p_to: to });
    } catch (error) {
      if (!/not installed|could not find the function/i.test(error.message)) { toast(`Not renamed: ${error.message}`, 'err'); return false; }
      const named = EX.data.exams.filter(ex => JSON.stringify(ex.group_plan || {}).includes(JSON.stringify(from)));
      if (named.length || codeGroupSize(from)) { toast(`Not renamed: ${named.length ? `${named.map(examTitle).join(', ')} ${named.length === 1 ? 'uses' : 'use'}` : 'exam codes use'} this group. Apply the latest supabase/exams/2-functions.sql first.`, 'err'); return false; }
      return setStudentGroups(Object.fromEntries(EX.data.students.filter(s => s.group_name === from).map(s => [s.id, to])),
        `${groupLabel(from)} is now ${groupLabel(to)}`);
    }
    // As renamed on the server: the students and the exams that name it.
    const data = await rpc('exam_course', { p_sheet: EX.course, p_archive: EX.isArchive }).catch(() => null);
    if (data?.students) EX.data.students = data.students;
    else EX.data.students.forEach(s => { if (s.group_name === from) s.group_name = to; });
    if (data?.code_groups) EX.data.code_groups = data.code_groups;
    if (data?.exams) EX.data.exams = data.exams;
    if (_studentGroup === from) _studentGroup = to;
    if (_codeGroup === from) _codeGroup = to;
    if (EX.subGroup === from) EX.subGroup = to;
    toast(`${groupLabel(from)} is now ${groupLabel(to)} (${countOfKind(kind, n)})`, 'ok');
    redrawStudents();
    return true;
  }

  // One group removed: those in it are left without a group. Exams that name it are said first.
  async function removeGroup(g, kind = 'students') {
    if (!requirePermission(canManage())) return false;
    const K = GROUP_KINDS[kind], picked = K.items().filter(i => K.groupOf(i) === g);
    const named = EX.data.exams.filter(ex => JSON.stringify(ex.group_plan || {}).includes(JSON.stringify(g)));
    if (!(await confirmDialog(`Remove ${groupLabel(g)}? ${picked.length === 1 ? `The ${K.one}` : `The ${countOfKind(kind, picked.length)}`} in it will have no group.${named.length
      ? ` ${listText(named.map(examTitle))} ${named.length === 1 ? 'uses' : 'use'} this group: check ${named.length === 1 ? 'its' : 'their'} settings after.` : ''}`,
    { title: 'Remove Group', okLabel: 'Remove', danger: true, okIcon: 'fa-trash-can' }))) return false;
    return setGroupsOf(kind, Object.fromEntries(picked.map(i => [K.id(i), ''])), `${groupLabel(g)} removed`);
  }

  // Saves groups ({student id: group}, '' none) and shows them, without loading the list again.
  async function setStudentGroups(map, message = '') {
    if (!requirePermission(canManage())) return false;
    const before = courseGroups().join('\u0001');
    try {
      await rpc('exam_set_groups', { p_sheet: EX.course, p_archive: EX.isArchive, p_groups: map });
    } catch (error) {
      toast(`Not saved: ${error.message}`, 'err');
      return false;
    }
    EX.data.students.forEach(s => { if (s.id in map) s.group_name = map[s.id]; });
    if (message) toast(message, 'ok');
    if (courseGroups().join('\u0001') !== before) redrawStudents();
    else {
      const chips = document.getElementById('st-groups');
      if (chips) chips.innerHTML = groupChipsHtml();
      renderStudentPage();
    }
    return true;
  }

  // The tab again from what is loaded (a group added or gone changes its columns), where it was.
  function redrawStudents() {
    const body = document.getElementById('section-body');
    if (S.section !== 'students' || !body) return;
    const page = _studentPage, y = window.scrollY;
    if (_studentGroup && _studentGroup !== NO_GROUP && !courseGroups().includes(_studentGroup)) _studentGroup = '';
    if (_studentGroup === NO_GROUP && !groupSize(NO_GROUP)) _studentGroup = '';
    if (_bookSort?.key === 'group' && !hasGroups()) _bookSort = null;
    renderStudents(body);
    finishSectionLoad(body);
    _studentPage = page;
    renderStudentPage();
    body.querySelectorAll(FOR_VIEWERS).forEach(el => { el.disabled = false; });
    window.scrollTo({ top: y });
  }

  // Group for the selected: a group of the course (one press), a new one, or none.
  function openSetGroup(chosen) {
    chosen = chosen.filter(Boolean);
    if (!chosen.length || !requirePermission(canManage())) return;
    const ov = overlay('student-group', { wide: false });
    const groups = courseGroups();
    const who = chosen.length === 1 ? (chosen[0].full_name || chosen[0].email) : `${chosen.length} students`;
    // All of them in one group already: that one is marked.
    const now = new Set(chosen.map(s => s.group_name || ''));
    const current = now.size === 1 ? [...now][0] : null;
    ov.title(`Assign a group: ${who}`);
    ov.body.innerHTML = `${groups.length ? `<p class="form-label">Move ${chosen.length === 1 ? 'them' : 'all of them'} to</p>
      <div class="group-choices">${groups.map(g => `<button type="button" class="btn-sm btn-secondary" data-set-group="${x(g)}" ${current === g ? 'aria-pressed="true" title="They are in it now"' : ''}>${x(groupLabel(g))} <span class="exam-muted">${NUMBER.format(groupSize(g))}</span></button>`).join('')}
        <button type="button" class="btn-sm btn-secondary" data-set-group="" ${current === '' ? 'aria-pressed="true" title="They have none now"' : ''}>No group</button></div>` : ''}
      <div class="form-group" data-no-dirty><label class="form-label" for="student-group-new">${groups.length ? 'Or create a new group' : 'New group'}</label>
        <span class="group-new-row"><input type="text" id="student-group-new" maxlength="40" autocomplete="off" value="${x(nextGroupName(groups))}">
        <button type="button" class="btn-sm btn-green" id="student-group-make"><i class="fa-solid fa-plus"></i> Create and assign</button></span></div>`;
    ov.foot.innerHTML = '';
    const apply = async group => {
      ov.body.querySelectorAll('button').forEach(b => { b.disabled = true; });
      const map = Object.fromEntries(chosen.map(s => [s.id, group]));
      if (await setStudentGroups(map, group ? `${who}: ${groupLabel(group)}` : `${who}: no group`)) ov.close();
      else ov.body.querySelectorAll('button').forEach(b => { b.disabled = false; });
    };
    ov.body.onclick = e => { const b = e.target.closest('[data-set-group]'); if (b) apply(b.dataset.setGroup); };
    const make = () => {
      const name = document.getElementById('student-group-new').value.trim();
      const problem = groupNameProblem(name, groups);
      if (problem) return toast(problem, 'err');
      apply(name);
    };
    document.getElementById('student-group-make').onclick = make;
    document.getElementById('student-group-new').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); make(); } };
    ov.open();
    setTimeout(() => (ov.body.querySelector('[data-set-group]') || document.getElementById('student-group-new'))?.focus(), 60);
  }

  // Groups: what there is, then split the class (or just those without a group), paste each
  // group's list, copy another course's groups, or remove them all. kind: 'students', or 'codes'
  // for the exam codes (the same group names; copied only from a course of the same semester).
  function openGroupsDialog(kind = 'students') {
    if (!requirePermission(canManage())) return;
    const K = GROUP_KINDS[kind];
    const codes = kind === 'codes';
    const items = K.items();
    const ov = overlay('student-groups', { wide: true });
    ov.title(codes ? 'Groups: exam codes' : 'Groups');
    // The groups as they are (a tile each, with its emails or exam codes to copy), then the ways to
    // make them; removing them all at the foot.
    let tab = 'split';
    const render = () => {
      const groups = K.groups(), none = K.size(NO_GROUP);
      const tile = (value, label, n, muted = false) => `<div class="group-tile${muted ? ' is-none' : ''}"${muted ? '' : ` style="${groupStyle(value)}"`}>
          <span class="group-tile-name">${x(label)}</span>
          <span class="group-tile-count">${countOfKind(kind, n)}</span>
          <span class="group-tile-btns">${muted ? '' : `<button type="button" class="qcard-btn group-tile-copy" data-group-rename="${x(value)}" title="Rename ${x(label)}" aria-label="Rename ${x(label)}"><i class="fa-solid fa-pen"></i></button>
          <button type="button" class="qcard-btn group-tile-copy" data-group-remove="${x(value)}" title="Remove ${x(label)}" aria-label="Remove ${x(label)}"><i class="fa-solid fa-trash"></i></button>`}
          <button type="button" class="qcard-btn group-tile-copy" data-group-emails="${x(value)}" title="Copy the ${codes ? 'exam codes' : 'emails'} of ${x(label.toLowerCase() === 'no group' ? 'those without a group' : label)}" aria-label="Copy the ${codes ? 'exam codes' : 'emails'} of ${x(label)}"><i class="${codes ? 'fa-regular fa-copy' : 'fa-regular fa-envelope'}"></i></button></span>
        </div>`;
      ov.body.innerHTML = `
        <p class="form-hint group-intro">${codes
          ? 'For anonymous exams in turns, or a paper for one group. Use the students\' group names.'
          : 'For exams in turns (a lab with fewer computers), or a paper for one group. Each exam\'s settings give each group its time.'}</p>
        <div class="group-tiles">${groups.length ? groups.map(g => tile(g, groupLabel(g), K.size(g))).join('') + (none ? tile(NO_GROUP, 'No group', none, true) : '')
          : `<p class="group-empty"><i class="fa-solid fa-people-group" aria-hidden="true"></i>No groups yet.</p>`}</div>
        <div class="group-tabs" role="tablist" aria-label="Make groups">
          <button type="button" role="tab" data-group-tab="split" aria-selected="${tab === 'split'}"><i class="fa-solid fa-scissors" aria-hidden="true"></i>Split the ${codes ? 'exam codes' : 'class'}</button>
          <button type="button" role="tab" data-group-tab="paste" aria-selected="${tab === 'paste'}"><i class="fa-solid fa-paste" aria-hidden="true"></i>Paste a list</button>
          <button type="button" role="tab" data-group-tab="copy" aria-selected="${tab === 'copy'}"><i class="fa-solid fa-copy" aria-hidden="true"></i>Copy from another course</button>
        </div>
        <section class="group-panel group-split" data-group-panel="split" data-no-dirty ${tab === 'split' ? '' : 'hidden'}>
          ${groups.length && none ? `<div class="group-who" role="radiogroup" aria-label="Who">
              <label><input type="radio" name="group-split-who" value="new" checked><span>Only the ${countOfKind(kind, none)} without a group <span class="exam-muted">(they join the smallest groups)</span></span></label>
              <label><input type="radio" name="group-split-who" value="all"><span>All of them <span class="exam-muted">(replaces the groups there are)</span></span></label></div>` : ''}
          <div class="group-split-fields">
            <label class="group-field" data-split-new><span class="form-label">Number of groups</span><input type="number" id="group-split-n" min="2" max="12" step="1" value="${Math.max(2, groups.length || 2)}"></label>
            <label class="group-field" data-split-new><span class="form-label">Naming</span><select id="group-split-names">${Object.entries(GROUP_NAMINGS).map(([id, n]) => `<option value="${id}" ${id === namingOf(groups.length ? groups : allGroups()) ? 'selected' : ''}>${x(n.label)}</option>`).join('')}</select></label>
            <label class="group-field"><span class="form-label">Order</span><select id="group-split-order"><option value="list">${codes ? 'As EIS lists them' : 'Class-list order'}</option><option value="name">${codes ? 'By exam code' : 'Alphabetical, by name'}</option><option value="random">Random</option></select></label>
          </div>
          <div class="group-preview" id="group-split-preview" aria-live="polite"></div>
          <div class="group-panel-foot"><button type="button" class="btn-sm btn-green" id="group-split-go"><i class="fa-solid fa-scissors"></i> Split</button></div>
        </section>
        <section class="group-panel group-paste" data-group-panel="paste" data-no-dirty ${tab === 'paste' ? '' : 'hidden'}>
          <p class="form-hint">${codes
            ? 'Paste a group\'s exam codes, or their rows from EIS. Those found join the group; then the next group.'
            : 'Paste a group\'s emails, or their rows from EIS. Those found (by email or student ID no.) join the group; then the next group.'}</p>
          <div class="group-split-fields">
            <label class="group-field"><span class="form-label">Group</span><select id="group-paste-to">
              ${[...new Set([...groups, ...allGroups()])].sort(byGroupName).map(g => `<option value="${x(g)}">${x(groupLabel(g))}</option>`).join('')}
              <option value="${PASTE_NEW}" selected>New group</option></select></label>
            <label class="group-field" id="group-paste-new-wrap"><span class="form-label">Name</span><input type="text" id="group-paste-new" maxlength="40" autocomplete="off" value="${x(nextGroupName(groups))}"></label>
          </div>
          <textarea id="group-paste-text" class="group-paste-text" rows="3" spellcheck="false" aria-label="The group's ${codes ? 'exam codes' : 'students'}"></textarea>
          <div class="group-preview" id="group-paste-preview" aria-live="polite"></div>
          <div class="group-panel-foot"><button type="button" class="btn-sm btn-green" id="group-paste-go"><i class="fa-solid fa-user-plus"></i> Put them in the group</button></div>
        </section>
        <section class="group-panel" data-group-panel="copy" data-no-dirty ${tab === 'copy' ? '' : 'hidden'}>
          <p class="form-hint">${codes
            ? 'Each exam code takes its group there. Only courses of the same semester: in another, exam codes are other students.'
            : 'Each student takes their group there (by email or student ID no.); the others get none.'}</p>
          <div id="group-sources" class="group-sources"><p class="exam-muted"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Finding courses with groups…</p></div>
        </section>
        ${groups.length ? `<div class="group-danger"><button type="button" class="exam-link-btn group-clear" id="group-clear"><i class="fa-solid fa-trash" aria-hidden="true"></i>Remove every group</button></div>` : ''}`;
      wireSplit();
      wirePaste();
      loadSources();
      document.getElementById('group-clear')?.addEventListener('click', async () => {
        if (!(await confirmDialog(`Remove the groups of all ${countOfKind(kind, items.length)}? Exams with group times keep them.`, { title: 'Remove Groups', okLabel: 'Remove', danger: true, okIcon: 'fa-trash-can' }))) return;
        if (await setGroupsOf(kind, Object.fromEntries(items.filter(i => K.groupOf(i)).map(i => [K.id(i), ''])), 'Groups removed')) render();
      });
    };
    // What a split would give: { id: group }.
    const plan = () => {
      const onlyNew = document.querySelector('input[name="group-split-who"]:checked')?.value === 'new';
      const order = document.getElementById('group-split-order').value;
      let list = items.filter(i => !onlyNew || !K.groupOf(i));
      if (order === 'name') list = [...list].sort((a, b) => K.name(a).localeCompare(K.name(b), undefined, { sensitivity: 'base', numeric: true }));
      if (order === 'random') {
        list = [...list];
        const r = crypto.getRandomValues(new Uint32Array(list.length));
        for (let i = list.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [list[i], list[j]] = [list[j], list[i]]; }
      }
      const map = {};
      if (onlyNew) {
        const sizes = new Map(K.groups().map(g => [g, K.size(g)]));
        for (const i of list) {
          const g = [...sizes.keys()].sort((a, b) => sizes.get(a) - sizes.get(b) || byGroupName(a, b))[0];
          map[K.id(i)] = g;
          sizes.set(g, sizes.get(g) + 1);
        }
        return map;
      }
      const n = Math.max(2, Math.min(12, Math.floor(Number(document.getElementById('group-split-n').value) || 2)));
      const naming = GROUP_NAMINGS[document.getElementById('group-split-names').value] || GROUP_NAMINGS.letters;
      const names = Array.from({ length: n }, (_, i) => naming.name(i));
      // As even as can be: the first groups one more when it doesn't divide.
      let at = 0;
      names.forEach((g, i) => {
        const size = Math.floor(list.length / n) + (i < list.length % n ? 1 : 0);
        list.slice(at, at + size).forEach(item => { map[K.id(item)] = g; });
        at += size;
      });
      return map;
    };
    let current = null;
    const wireSplit = () => {
      const preview = () => {
        const onlyNew = document.querySelector('input[name="group-split-who"]:checked')?.value === 'new';
        ov.body.querySelectorAll('[data-split-new]').forEach(el => { el.hidden = onlyNew; });
        current = plan();
        const counts = {};
        Object.values(current).forEach(g => { counts[g] = (counts[g] || 0) + 1; });
        const first = g => items.find(i => current[K.id(i)] === g);
        document.getElementById('group-split-preview').innerHTML = Object.keys(counts).length
          ? `<span class="group-preview-label">Preview</span>${Object.keys(counts).sort(byGroupName).map(g => `<span class="group-preview-item"><strong>${groupDot(g)}${x(groupLabel(g))}</strong><span>${onlyNew ? '+' : ''}${countOfKind(kind, counts[g])}</span>${onlyNew ? '' : `<small>first: ${x(first(g) != null ? K.name(first(g)) : '')}</small>`}</span>`).join('')}`
          : `<span class="exam-muted">Every ${K.one} has a group already.</span>`;
        document.getElementById('group-split-go').disabled = !Object.keys(current).length;
      };
      ov.body.querySelector('.group-split').onchange = preview;
      document.getElementById('group-split-n').oninput = preview;
      document.getElementById('group-split-go').onclick = async () => {
        const replacing = items.some(i => K.groupOf(i)) && Object.keys(current).length === items.length;
        if (replacing && !(await confirmDialog(`All the ${K.many} get a new group, replacing the ones they have. Check the exams with group times.`, { title: 'Split Again', okLabel: 'Split' }))) return;
        if (await setGroupsOf(kind, current, `Split into ${new Set(Object.values(current)).size} groups`)) render();
      };
      preview();
    };
    // Paste a list: those in it join the group chosen (a new one, or one there is).
    const wirePaste = () => {
      const to = document.getElementById('group-paste-to'), name = document.getElementById('group-paste-new');
      const text = document.getElementById('group-paste-text'), go = document.getElementById('group-paste-go');
      const target = () => (to.value === PASTE_NEW ? name.value.trim() : to.value);
      let found = [];
      const preview = () => {
        document.getElementById('group-paste-new-wrap').hidden = to.value !== PASTE_NEW;
        const box = document.getElementById('group-paste-preview');
        const pasted = codes ? { found: codesInText(text.value), unknown: [] } : studentsInText(text.value);
        const g = target();
        found = pasted.found;
        const joining = found.filter(i => K.groupOf(i) !== g);
        const already = found.length - joining.length;
        // Where those joining come from: no group, or another (they move).
        const from = {};
        joining.forEach(i => { const k = K.groupOf(i) || NO_GROUP; from[k] = (from[k] || 0) + 1; });
        const fromText = Object.keys(from).sort((a, b) => (a === NO_GROUP) - (b === NO_GROUP) || byGroupName(a, b))
          .map(k => `${NUMBER.format(from[k])} ${k === NO_GROUP ? 'without a group' : `from ${x(groupLabel(k))}`}`);
        // Everyone in the paste, a row each: who joins, who is in it already, who isn't on this list.
        const count = found.length + pasted.unknown.length;
        const row = (name, no, now, state, kindOf) => `<tr><td>${x(name)}</td>${codes ? '' : `<td>${x(no)}</td>`}<td data-f="${x(now ? groupLabel(now) : '')}">${now ? `${groupDot(now)}${x(groupLabel(now))}` : ''}</td><td><span class="badge${kindOf}">${state}</span></td></tr>`;
        const table = !count ? '' : `<div class="data-table-container group-paste-table"><table class="data-table">
          ${ownHeadsHtml([codes ? 'Exam Code' : 'Student', ...(codes ? [] : ['Student ID No.']), { label: 'Group now', filter: true, blank: 'No group' }, { label: 'Status', filter: true }], count)}<tbody>
          ${pasted.unknown.map(e => row(e, '', '', 'Not on this class list', ' exam-badge-late')).join('')}
          ${found.map(i => row(K.name(i), codes ? '' : i.student_no, K.groupOf(i), ...(K.groupOf(i) === g ? ['In it already', ''] : K.groupOf(i) ? ['Moves', ' exam-badge-submitted'] : ['Joins', ' exam-badge-graded']))).join('')}
          </tbody></table></div>`;
        box.hidden = !text.value.trim();
        box.innerHTML = !found.length ? `<span class="exam-muted">${codes ? 'None of this course\'s exam codes is in it: paste the exam codes, one a line, or their rows from EIS.' : 'No one on this class list is in it: paste their emails, or their rows from EIS.'}</span>${table}`
          : `<span class="group-preview-label">Preview</span><span class="group-preview-item"><strong>${g ? groupDot(g) : ''}${x(g ? groupLabel(g) : 'New group')}</strong><span>+${countOfKind(kind, joining.length)}</span>
            <small>${[...fromText, already ? `${NUMBER.format(already)} in it already` : ''].filter(Boolean).join(', ')}</small></span>
            ${table}`;
        go.disabled = !joining.length;
      };
      to.onchange = preview;
      name.oninput = preview;
      text.oninput = preview;
      go.onclick = async () => {
        const g = target();
        const problem = groupNameProblem(g);
        if (problem) { toast(problem, 'err'); if (to.value === PASTE_NEW) name.focus(); return; }
        const joining = found.filter(i => K.groupOf(i) !== g);
        if (!joining.length) return;
        const moved = joining.filter(i => K.groupOf(i)).length;
        go.disabled = true;
        const done = await setGroupsOf(kind, Object.fromEntries(joining.map(i => [K.id(i), g])),
          `${countOfKind(kind, joining.length)} in ${groupLabel(g)}${moved ? ` (${NUMBER.format(moved)} moved from another group)` : ''}`);
        if (done) render(); // the tiles again, an empty box for the next group's list
        else go.disabled = false;
      };
      preview();
    };
    // Other courses with groups: for students, any you teach; for exam codes, those of the same
    // semester only (the server says which).
    const loadSources = async () => {
      const box = document.getElementById('group-sources');
      let sources;
      try { sources = await rpc('exam_group_sources', { p_sheet: EX.course, p_archive: EX.isArchive }); }
      catch (error) { if (box?.isConnected) box.innerHTML = `<p class="exam-error">${x(error.message)}</p>`; return; }
      if (!box?.isConnected) return;
      const groupsOf = c => (codes ? c.code_groups : c.groups) || {};
      sources = (sources || []).filter(c => Object.keys(groupsOf(c)).length && (!codes || c.same_semester));
      if (!sources.length) {
        box.innerHTML = `<p class="exam-muted">${codes ? 'No other course of this semester has exam codes in groups yet.' : 'No other course you teach has groups yet.'}</p>`;
        return;
      }
      const matchedOf = c => (codes ? c.codes_matched : c.matched) || 0;
      box.innerHTML = `<div class="group-source-list">${sources.map((c, i) => `<label class="group-source">
          <input type="radio" name="group-source" value="${i}" ${i ? '' : 'checked'}>
          <span class="group-source-name"><strong>${x(c.code || c.sheet_name)}</strong> ${x(c.title || '')}<span class="exam-muted">${x([c.semester, c.year].filter(Boolean).join(' '))}${c.archived ? ', archived' : ''}</span></span>
          <span class="group-source-groups">${Object.keys(groupsOf(c)).sort(byGroupName).map(g => `<span class="exam-item-group" style="${groupStyle(g)}" title="${x(`${groupLabel(g)}: ${countOfKind(kind, groupsOf(c)[g])}`)}"><b>${x(groupLabel(g))}</b>${NUMBER.format(groupsOf(c)[g])}</span>`).join('')}</span>
          <span class="group-source-match">${NUMBER.format(matchedOf(c))} of ${NUMBER.format(items.length)} here</span></label>`).join('')}</div>
        <div class="group-panel-foot"><button type="button" class="btn-sm btn-green" id="group-copy-go"><i class="fa-solid fa-copy"></i> Copy their groups</button></div>`;
      document.getElementById('group-copy-go').onclick = async () => {
        const c = sources[Number(document.querySelector('input[name="group-source"]:checked')?.value)];
        if (!c) return;
        const missing = items.length - matchedOf(c);
        const had = items.some(i => K.groupOf(i));
        if (!(await confirmDialog(`Copy the ${codes ? 'exam codes\' ' : ''}groups of ${c.code || c.sheet_name}${c.semester ? ` (${[c.semester, c.year].filter(Boolean).join(' ')})` : ''}? ${missing ? `${countOfKind(kind, missing)} ${missing === 1 ? 'is' : 'are'} not on its list and get${missing === 1 ? 's' : ''} no group.` : `Every ${K.one} here is on its list.`}${had ? ' The groups here now are replaced.' : ''}`,
          { title: 'Copy Groups', okLabel: 'Copy', okIcon: 'fa-copy' }))) return;
        try {
          await rpc(codes ? 'exam_copy_code_groups' : 'exam_copy_groups', { p_sheet: EX.course, p_archive: EX.isArchive, p_from_sheet: c.sheet_name, p_from_archive: !!c.archived });
        } catch (error) { toast(`Not copied: ${error.message}`, 'err'); return; }
        // The groups as copied: loaded again (matched on the server).
        const data = await rpc('exam_course', { p_sheet: EX.course, p_archive: EX.isArchive }).catch(() => null);
        if (data?.students) EX.data.students = data.students;
        if (data?.code_groups) EX.data.code_groups = data.code_groups;
        const without = K.size(NO_GROUP);
        toast(`Groups copied${without ? `; ${countOfKind(kind, without)} without a group` : ''}`, 'ok');
        redrawStudents();
        render();
      };
    };
    // The tabs, and a group's emails or exam codes (set as a property: the dialog is kept and opened again).
    ov.body.onclick = e => {
      const tabBtn = e.target.closest('[data-group-tab]');
      if (tabBtn) {
        tab = tabBtn.dataset.groupTab;
        ov.body.querySelectorAll('[data-group-tab]').forEach(b => b.setAttribute('aria-selected', String(b === tabBtn)));
        ov.body.querySelectorAll('[data-group-panel]').forEach(p => { p.hidden = p.dataset.groupPanel !== tab; });
        return;
      }
      const ren = e.target.closest('[data-group-rename]');
      if (ren) return renameGroup(ren.dataset.groupRename, kind).then(done => { if (done) render(); });
      const gone = e.target.closest('[data-group-remove]');
      if (gone) return removeGroup(gone.dataset.groupRemove, kind).then(done => { if (done) render(); });
      const mail = e.target.closest('[data-group-emails]');
      if (mail) {
        const g = mail.dataset.groupEmails;
        const who = g === NO_GROUP ? 'without a group' : groupLabel(g);
        const picked = items.filter(i => (g === NO_GROUP ? !K.groupOf(i) : K.groupOf(i) === g));
        if (!codes) return copyEmails(picked, who);
        copyCodes(picked, who);
      }
    };
    ov.foot.innerHTML = '<button class="btn-sm btn-secondary" type="button" data-close>Close</button>';
    render();
    ov.open();
  }

  // ── Selecting students ──
  // Select all, Ctrl+A and Shift ranges take every student the search finds, on every page.
  const matchingIds = () => matchingStudents().map(s => s.id);
  const selectedStudents = () => EX.data.students.filter(s => _selected.has(s.id));

  function updateSelection() {
    if (!document.getElementById('student-rows')) return;
    document.querySelectorAll('#student-rows tr[data-student-id]').forEach(tr => {
      const on = _selected.has(tr.dataset.studentId);
      tr.classList.toggle('is-selected', on);
      tr.setAttribute('aria-selected', String(on));
      tr.querySelector('.row-check').checked = on;
    });
    const ids = matchingIds();
    const all = ids.length > 0 && ids.every(id => _selected.has(id));
    const checkAll = document.getElementById('students-check-all');
    checkAll.checked = all;
    checkAll.indeterminate = !all && ids.some(id => _selected.has(id));
    const n = _selected.size;
    // Ticked in an earlier search or group stay ticked: the count says how many aren't shown.
    const shown = new Set(ids);
    const hidden = [..._selected].filter(id => !shown.has(id)).length;
    document.getElementById('student-selection').textContent = n ? `${n} selected${hidden ? ` (${hidden} not shown)` : ''}` : '';
    document.querySelectorAll('[data-sel="edit"], [data-sel="delete"], [data-sel="group"]').forEach(b => { b.disabled = !n; });
    const clear = document.querySelector('[data-sel="clear"]');
    if (clear) clear.hidden = !n;
  }

  // Select all: everyone shown (the search, the group), added to those ticked before; unticked,
  // those shown leave the selection, the others stay.
  function selectAll(on = true) {
    matchingIds().forEach(id => (on ? _selected.add(id) : _selected.delete(id)));
    updateSelection();
  }

  // A name opens the record. The checkbox, or anywhere in its cell, ticks or unticks that row
  // (the selection builds up: search, tick, search again, tick more). Elsewhere a click selects
  // that row only; Ctrl/Cmd toggles it; Shift selects the range from the last clicked row. While
  // some ticked students are not shown (another search or group), a click anywhere in a row
  // toggles it too: it never drops students that can't be seen.
  function onStudentRowClick(e) {
    const tr = e.target.closest('tr[data-student-id]');
    if (!tr || e.target.closest('a')) return;
    const picked = window.getSelection();
    if (picked && !picked.isCollapsed && tr.contains(picked.anchorNode)) return; // text selected, to copy
    const id = tr.dataset.studentId;
    if (e.target.closest('.gb-group-pick')) return; // its own change
    if (e.target.closest('[data-open-student]')) return openStudentRecord(EX.data.students.find(s => s.id === id));
    const rows = matchingIds();
    const shown = new Set(rows);
    const viaCheck = !!e.target.closest('.row-check, .select-cell') || [..._selected].some(s => !shown.has(s));
    if (e.shiftKey && _anchor) {
      const [a, b] = [rows.indexOf(_anchor), rows.indexOf(id)].sort((p, q) => p - q);
      if (a >= 0) {
        if (!(e.ctrlKey || e.metaKey || viaCheck)) _selected.clear();
        rows.slice(a, b + 1).forEach(r => _selected.add(r));
        _anchor = id;
        updateSelection();
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || viaCheck) {
      if (_selected.has(id)) _selected.delete(id); else _selected.add(id);
    } else if (_selected.size === 1 && _selected.has(id)) {
      _selected.clear();
    } else {
      _selected.clear();
      _selected.add(id);
    }
    _anchor = id;
    updateSelection();
  }

  function filterStudents(e) {
    _studentQuery = e.target.value.trim().toLowerCase();
    _studentPage = 0;
    renderStudentPage(); // what is ticked stays ticked, shown or not
  }

  function onStudentToolbar(e) {
    const action = e.target.closest('[data-sel]')?.dataset.sel;
    if (action === 'clear') { _selected.clear(); updateSelection(); }
    else if (action === 'edit') editSelected();
    else if (action === 'delete') deleteSelected();
    else if (action === 'group') openSetGroup(selectedStudents());
  }

  // Ctrl/Cmd+A selects every student once one is selected; Escape clears; Delete removes.
  document.addEventListener('keydown', e => {
    if (S.section !== 'students' || !_selected.size || !document.getElementById('student-rows')) return;
    // In a field, its own keys; a checkbox just ticked (Select all) is not one.
    if (e.target.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('.modal-overlay.open')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(true); }
    else if (e.key === 'Escape') { _selected.clear(); updateSelection(); }
    else if (e.key === 'Delete' && canManage()) { e.preventDefault(); deleteSelected(); }
  });

  const nameOf = s => s.full_name || s.email || s.student_no;
  // "Bora Hoxha, Dea Leka, and 4 more".
  const namesText = (list, most = 5) => `${list.slice(0, most).map(nameOf).join(', ')}${list.length > most ? `, and ${list.length - most} more` : ''}`;

  async function deleteSelected(chosen = selectedStudents()) {
    if (!chosen.length || !requirePermission(canManage())) return false;
    // By name, and saying how many are ticked but not on screen now (another search or filter).
    const who = chosen.length === 1 ? nameOf(chosen[0]) : `${chosen.length} students (${namesText(chosen)})`;
    const shown = new Set(matchingIds());
    const unseen = chosen.length > 1 ? chosen.filter(s => !shown.has(s.id)).length : 0;
    if (!(await confirmDialog(`Remove ${who} from the list?${unseen ? ` ${unseen} of them ${unseen === 1 ? 'is' : 'are'} not shown now.` : ''} Their submissions and grades are kept.`,
      { title: chosen.length === 1 ? 'Remove Student' : 'Remove Students', okLabel: 'Remove', danger: true, okIcon: 'fa-trash-can' }))) return false;
    try {
      await rpc('exam_save_students', { p_sheet: EX.course, p_archive: EX.isArchive, p_students: [], p_remove: chosen.map(s => s.id) });
      chosen.forEach(s => _selected.delete(s.id));
      toast(chosen.length === 1 ? 'Student removed' : `${chosen.length} students removed`, 'ok');
      await reloadStudentsKeepingPlace();
      return true;
    } catch (error) {
      toast(error.message, 'err');
      return false;
    }
  }

  const editSelected = () => editStudents(selectedStudents());

  // Saves the whole list, so everyone keeps their place in it; ids make these edits, not a paste.
  async function saveStudentChanges(ids, changes, extra = []) {
    const list = EX.data.students.map(({ id, student_no, full_name, email, programme, exam_code, note, group_name }) =>
      ({ id, student_no, full_name, email, programme, exam_code, note, group_name: group_name || '', ...(ids.has(id) ? changes : {}) }));
    await rpc('exam_save_students', { p_sheet: EX.course, p_archive: EX.isArchive, p_students: [...list, ...extra], p_remove: [] });
  }

  // The fields of one student, checked as the server will: a name, a valid email, and an email
  // and student ID nobody else on the list has.
  function studentFieldsHtml(s = {}) {
    const field = (id, label, value, extra = '') => `<div class="form-group"><label class="form-label" for="${id}">${label}</label>
      <input type="text" id="${id}" value="${x(value || '')}" autocomplete="off" ${extra}></div>`;
    return `<div class="sg-grid">${field('student-f-name', 'Name', s.full_name)}
      ${field('student-f-email', 'Email', s.email, 'inputmode="email" spellcheck="false"')}
      ${field('student-f-no', 'Student ID No.', s.student_no, 'inputmode="numeric"')}
      ${field('student-f-programme', 'Programme', s.programme, 'data-suggest="student-programme"')}</div>
      <div class="sg-grid">
        <div class="form-group"><label class="form-label" for="student-f-note">Note <span class="label-note">only you see it</span></label>
          <input type="text" id="student-f-note" value="${x(s.note || '')}" autocomplete="off"></div>
        <div class="form-group"><label class="form-label" for="student-f-group">Group <span class="label-note">for exams in turns</span></label>
          <input type="text" id="student-f-group" value="${x(s.group_name || '')}" data-suggest="student-group" maxlength="40" autocomplete="off"></div>
      </div>`;
  }

  function readStudentFields(current = null) {
    const val = id => document.getElementById(id)?.value.trim() ?? '';
    const changes = { full_name: val('student-f-name'), email: val('student-f-email').toLowerCase(), student_no: val('student-f-no'),
      programme: val('student-f-programme'), note: val('student-f-note'), group_name: val('student-f-group') };
    const others = EX.data.students.filter(s => s.id !== current?.id);
    // A group typed in other capitals ("a" for A) is that group, not a second one.
    const same = courseGroups().find(g => g.toLowerCase() === changes.group_name.toLowerCase());
    if (same) changes.group_name = same;
    if (!changes.full_name) return { problem: 'Enter the name', field: 'student-f-name' };
    if (!EMAIL_RE.test(changes.email)) return { problem: 'Enter a valid email', field: 'student-f-email' };
    const sameEmail = others.find(s => s.email === changes.email);
    if (sameEmail) return { problem: `${nameOf(sameEmail)} has this email`, field: 'student-f-email' };
    const sameNo = changes.student_no && others.find(s => s.student_no === changes.student_no);
    if (sameNo) return { problem: `${nameOf(sameNo)} has this student ID no.`, field: 'student-f-no' };
    const groupProblem = changes.group_name ? groupNameProblem(changes.group_name) : '';
    if (groupProblem) return { problem: groupProblem, field: 'student-f-group' };
    return { changes };
  }
  // The field to correct, marked until it is typed in.
  function markField(id) {
    const input = document.getElementById(id);
    if (!input) return;
    input.classList.add('field-error');
    input.addEventListener('input', () => input.classList.remove('field-error'), { once: true });
    input.focus();
  }

  // Several students: their programme. (One student is edited in their record.)
  function editStudents(chosen) {
    chosen = chosen.filter(Boolean);
    if (!chosen.length || !requirePermission(canManage())) return;
    if (chosen.length === 1) return openStudentRecord(chosen[0]);
    const programmes = [...new Set(chosen.map(s => s.programme || ''))];
    const ov = overlay('student-edit', { wide: false });
    ov.title(`Programme of ${chosen.length} students`);
    ov.body.innerHTML = `<p>${x(namesText(chosen))}.</p>
      <div class="form-group"><label class="form-label" for="student-f-programme">Programme</label>
        <input type="text" id="student-f-programme" value="${programmes.length === 1 ? x(programmes[0]) : ''}" data-suggest="student-programme" autocomplete="off"
          placeholder="${programmes.length > 1 ? 'Different for each' : ''}"></div>`;
    ov.foot.innerHTML = `<button class="btn-sm btn-green" type="button" id="student-edit-save"><i class="fa-solid fa-floppy-disk" style="margin-right:5px"></i>Save</button>`;
    const save = async () => {
      const programme = document.getElementById('student-f-programme').value.trim();
      if (!programme && programmes.length > 1) { toast('Type the programme to give them all', 'err'); return; }
      const btn = document.getElementById('student-edit-save');
      btn.disabled = true;
      try {
        await saveStudentChanges(new Set(chosen.map(s => s.id)), { programme });
        ov.close();
        toast(`${chosen.length} students saved`, 'ok');
        await reloadStudentsKeepingPlace();
      } catch (error) {
        toast('Save failed: ' + error.message, 'err');
      } finally {
        btn.disabled = false;
      }
    };
    document.getElementById('student-edit-save').onclick = save;
    ov.body.onkeydown = e => { if (e.key === 'Enter' && !e.defaultPrevented && e.target.matches('input')) { e.preventDefault(); save(); } };
    ov.open();
    setTimeout(() => ov.body.querySelector('input')?.focus(), 60);
  }

  // A student's record: their details (to edit), their grades in this course's named exams,
  // and in the other courses they took that you can see (exam_student_record). Anonymous
  // exams are never matched to a student, so they are not here. student null: a new student,
  // with the programme and group of the one typed before (preset).
  function openStudentRecord(student = null, preset = {}) {
    const manage = canManage();
    const ov = overlay('student-record', { wide: true });
    ov.title(student ? student.full_name || student.email : 'New student');
    ov.body.innerHTML = `
      <section class="record-section"><h4 class="exam-edit-head"><i class="fa-solid fa-id-card" aria-hidden="true"></i>Details</h4>${studentFieldsHtml(student || preset)}</section>
      ${student ? `<section class="record-section"><h4 class="exam-edit-head"><i class="fa-solid fa-chart-simple" aria-hidden="true"></i>Grades</h4>
        <div id="record-grades"><div class="skeleton skeleton-card"></div></div>
        <p class="form-hint">Every course you can see, by email and student ID no. Exams by exam code are never listed.</p></section>` : ''}`;
    ov.foot.innerHTML = `${student && manage ? '<button class="btn-sm btn-red foot-start" type="button" id="record-remove"><i class="fa-solid fa-trash" style="margin-right:5px"></i>Remove from the list</button>' : ''}
      ${manage && !student ? '<button class="btn-sm btn-secondary" type="button" id="record-next"><i class="fa-solid fa-user-plus" style="margin-right:5px"></i>Add and type another</button>' : ''}
      ${manage ? `<button class="btn-sm btn-green" type="button" id="record-save"><i class="fa-solid fa-floppy-disk" style="margin-right:5px"></i>${student ? 'Save' : 'Add student'}</button>` : ''}`;
    if (!manage) ov.body.querySelectorAll('input').forEach(i => { i.disabled = true; });
    const save = async (another = false) => {
      const { changes, problem, field } = readStudentFields(student);
      if (problem) { toast(problem, 'err'); markField(field); return; }
      const buttons = ov.foot.querySelectorAll('button');
      buttons.forEach(b => { b.disabled = true; });
      try {
        if (student) await saveStudentChanges(new Set([student.id]), changes);
        else await saveStudentChanges(new Set(), {}, [changes]);
        if (!another) ov.close();
        toast(student ? 'Student saved' : `${changes.full_name} added`, 'ok');
        await reloadStudentsKeepingPlace();
        if (another && ov.el.classList.contains('open')) openStudentRecord(null, { programme: changes.programme, group_name: changes.group_name });
      } catch (error) {
        toast('Save failed: ' + error.message, 'err');
      } finally {
        buttons.forEach(b => { b.disabled = false; });
      }
    };
    document.getElementById('record-save')?.addEventListener('click', () => save());
    document.getElementById('record-next')?.addEventListener('click', () => save(true));
    document.getElementById('record-remove')?.addEventListener('click', async () => { if (await deleteSelected([student])) ov.close(); });
    ov.body.onkeydown = e => { if (e.key === 'Enter' && !e.defaultPrevented && e.target.matches('input') && manage) { e.preventDefault(); save(); } };
    ov.open();
    if (!student) setTimeout(() => document.getElementById('student-f-name')?.focus(), 60);
    if (student) loadStudentRecord(student);
  }

  async function loadStudentRecord(student) {
    const box = document.getElementById('record-grades');
    let record;
    try {
      record = await rpc('exam_student_record', { p_student: student.id });
    } catch (error) {
      if (box) box.innerHTML = `<p class="exam-error">The grades could not be loaded: ${x(error.message)}</p>`;
      return;
    }
    if (!box?.isConnected) return;
    const courses = (record || []).filter(c => c.exams.length || c.current);
    box.innerHTML = courses.length ? courses.map(c => {
      const term = [c.semester, c.year].filter(Boolean).join(' ');
      const rows = c.exams.map(e => {
        const sub = e.submission;
        const total = parseFloat(sub?.total), max = parseFloat(sub?.max), base = parseFloat(e.base) || 100;
        const grade = sub?.status === 'graded' && Number.isFinite(total) ? `<strong>${fmt(max > 0 ? total / max * base : total)}</strong> / ${fmt(base)}`
          : sub && sub.source !== 'manual' ? '<span class="exam-muted">Submitted, not graded</span>' : '<span class="exam-muted">No submission</span>';
        return `<tr><td>${x(e.label || typeLabel(e.type))}</td><td data-v="${Date.parse(e.starts_at) || ''}">${e.starts_at ? x(formatShortWhen(e.starts_at)) : ''}</td>
          <td data-v="${e.weight ?? ''}">${e.weight != null ? `${fmt(e.weight)}%` : ''}</td><td data-v="${sub?.status === 'graded' && Number.isFinite(total) ? (max > 0 ? total / max : total / base) : ''}">${grade}${sub?.late ? ' <span class="badge exam-badge-late">Late</span>' : ''}</td></tr>`;
      }).join('');
      return `<div class="record-course${c.current ? ' is-current' : ''}">
        <div class="record-course-head"><strong>${x(c.code || c.sheet_name)}</strong> ${x(c.title || '')}
          <span class="exam-muted">${x(term)}${c.archived ? ', archived' : ''}${c.current ? ', this course' : ''}</span></div>
        ${rows ? `<div class="data-table-container"><table class="data-table">${ownHeadsHtml(['Exam', 'Date', 'Weight', 'Grade'], c.exams.length)}<tbody>${rows}</tbody></table></div>`
          : '<p class="exam-muted">No named exams.</p>'}
      </div>`;
    }).join('') : '<p class="exam-muted">No grades yet.</p>';
  }

  // One exam code in the list: change or remove it. The list is saved at once, in its order.
  function editCode(index) {
    const codes = EX.data.codes;
    const code = codes[index];
    if (code == null || !requirePermission(canManage())) return;
    const ov = overlay('code-edit', { wide: false });
    ov.title(`Exam Code ${index + 1}`);
    const group = codeGroupOf(code), groups = allGroups();
    ov.body.innerHTML = `<div class="form-group"><label class="form-label" for="code-f-value">Exam Code</label>
      <input type="text" id="code-f-value" value="${x(code)}" autocomplete="off" spellcheck="false"></div>
      <p class="form-hint">Submissions already made with the old code keep it.</p>
      ${groups.length ? `<div class="form-group"><label class="form-label" for="code-f-group">Group</label>
        <select id="code-f-group"><option value="">No group</option>${groups.map(g => `<option value="${x(g)}" ${g === group ? 'selected' : ''}>${x(groupLabel(g))}</option>`).join('')}</select></div>` : ''}`;
    ov.foot.innerHTML = `<button class="btn-sm btn-red foot-start" type="button" id="code-edit-remove"><i class="fa-solid fa-trash" style="margin-right:5px"></i>Remove</button>
      <button class="btn-sm btn-green" type="button" id="code-edit-save"><i class="fa-solid fa-floppy-disk" style="margin-right:5px"></i>Save</button>`;
    const saveList = async (list, message) => {
      ov.foot.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        await rpc('exam_save_codes', { p_sheet: EX.course, p_archive: EX.isArchive, p_codes: list });
        ov.close();
        toast(message, 'ok');
        await reloadStudentsKeepingPlace();
      } catch (error) {
        toast('Save failed: ' + error.message, 'err');
      } finally {
        ov.foot.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    const save = async () => {
      const value = document.getElementById('code-f-value').value.trim();
      const newGroup = document.getElementById('code-f-group')?.value ?? group;
      if (!/^\S{1,32}$/.test(value)) { toast('An exam code is one word of at most 32 characters', 'err'); return; }
      if (value === code && newGroup === group) { ov.close(); return; }
      if (codes.some((c, i) => i !== index && c === value)) { toast('That exam code is already in the list', 'err'); return; }
      // Only its group: saved as such. A new code keeps the group chosen.
      if (value === code) { if (await setCodeGroups({ [code]: newGroup }, newGroup ? `${code}: ${groupLabel(newGroup)}` : `${code}: no group`)) ov.close(); return; }
      await saveList(codes.map((c, i) => i === index ? value : c), 'Exam code saved');
      if (newGroup) await setCodeGroups({ [value]: newGroup });
    };
    document.getElementById('code-edit-save').onclick = save;
    document.getElementById('code-edit-remove').onclick = async () => {
      if (await confirmDialog(`Remove the exam code ${code}? Submissions made with it are kept.`, { title: 'Remove Exam Code', okLabel: 'Remove', danger: true, okIcon: 'fa-trash-can' })) {
        await saveList(codes.filter((_, i) => i !== index), `Exam code ${code} removed`);
      }
    };
    ov.body.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
    ov.open();
    setTimeout(() => { const input = document.getElementById('code-f-value'); input.focus(); input.select(); }, 60);
  }

  // After a change, which saves at once: reload, on the same search, filters and page.
  async function reloadStudentsKeepingPlace() {
    const page = _studentPage;
    lockHeight(document.getElementById('section-body'));
    await loadStudentsSection({ keep: true });
    if (S.section !== 'students') return;
    _studentPage = page;
    renderStudentPage();
  }

  // ── Pasting from EIS ──
  // A student needs a name and an email; the student ID, programme and EIS status are read
  // when there. EIS rows look like "1.  02032407  Albi Kera  akera24@epoka.edu.al  Th: 96.15%
  // P: 80.77%  BA CE"; plain "Albi Kera  akera24@epoka.edu.al" lines work too. From a whole
  // copied page, lines that are not student rows are ignored, and only rows that look like a
  // student but cannot be read are reported. Attendance is dropped.
  function parseClassList(text) {
    const students = [], skipped = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const student = parseStudentLine(raw);
      if (student) students.push(student);
      else if (/^\d+\.\s*\d{5,}\b/.test(line) || (EMAIL_IN_TEXT.test(line) && /\b\d{5,}\b/.test(line))) skipped.push(line);
    }
    return { students, skipped };
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const EMAIL_IN_TEXT = /[^\s@<>(),;:"']+@[^\s@<>(),;:"']+\.[A-Za-z]{2,}/;

  // The class list's students named anywhere in a pasted text (emails one a line or in a row,
  // EIS rows, a whole copied page): by email, or by student ID. unknown: emails that are not on
  // the class list (a typo, or a student of another course).
  function studentsInText(text) {
    const emails = new Set((String(text || '').match(new RegExp(EMAIL_IN_TEXT.source, 'g')) || []).map(e => e.toLowerCase()));
    const numbers = new Set(String(text || '').match(/\b\d{5,}\b/g) || []);
    const students = EX.data.students;
    const found = students.filter(s => (s.email && emails.has(s.email.toLowerCase())) || (s.student_no && numbers.has(s.student_no)));
    const known = new Set(found.map(s => (s.email || '').toLowerCase()));
    return { found, unknown: [...emails].filter(e => !known.has(e)) };
  }
  const ATTENDANCE_RE = /\b(?:Th|P):\s*[\d.]+\s*%/gi;
  // EIS appends status to the name ("Armend Paci R EX", "Wiam Ettalhi Termination: 13 Jun
  // 2026"); that goes to the note.
  function parseStudentLine(raw) {
    const line = raw.trim();
    const found = line.match(EMAIL_IN_TEXT);
    if (!found) return null;
    const email = found[0].toLowerCase();
    const tabbed = raw.includes('\t');
    let before, after;
    if (tabbed) {
      const cells = raw.split('\t').map(c => c.trim()).filter(Boolean);
      const at = cells.findIndex(c => c.includes(found[0]));
      const rest = cells[at].replace(found[0], '').replace(/[<>()]/g, '').trim(); // "Name <email>"
      before = cells.slice(0, at).concat(rest ? [rest] : []);
      after = cells.slice(at + 1);
    } else {
      before = [line.slice(0, found.index).replace(/[<(]\s*$/, '').trim()].filter(Boolean);
      after = [line.slice(found.index + found[0].length).replace(/^\s*[>)]/, '').trim()].filter(Boolean);
    }
    // A leading row number ("1.") and student ID, then the name.
    let numbered = false, no = '';
    const words = before.join(' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (/^\d+\.$/.test(words[0] || '')) { words.shift(); numbered = true; }
    if (/^\d{5,}$/.test(words[0] || '')) no = words.shift();
    let name = words.join(' ');
    // Email first, then the name (two columns only): "akera24@epoka.edu.al  Albi Kera".
    if (!name && tabbed && after.length) name = after.shift();
    let note = '';
    const termination = name.match(/\s*(Termination:.*)$/i);
    if (termination) { note = termination[1].trim(); name = name.slice(0, termination.index).trim(); }
    const flags = name.match(/(?:\s+(?:R|EX))+$/);
    if (flags) { note = [flags[0].trim(), note].filter(Boolean).join(', '); name = name.slice(0, flags.index).trim(); }
    // Names have letters, and no digits, '@' or ':'. Without tabs, a row number or an ID to show
    // this is a student row, it takes two words, so a stray "Contact: …" line is not a student.
    if (!/\p{L}/u.test(name) || /[\d@:]/.test(name) || name.length > 80) return null;
    if (!(tabbed || numbered || no) && name.split(' ').length < 2) return null;
    const programme = after.join(' ').replace(ATTENDANCE_RE, '').replace(/\s+/g, ' ').trim();
    return { student_no: no, full_name: name, email, programme, note };
  }

  // A pasted student is someone already on the list: by email first (it keeps their data), else
  // by student ID (an email that changed).
  const matchOf = p => EX.data.students.find(s => s.email === p.email) || EX.data.students.find(s => p.student_no && s.student_no === p.student_no);
  const sameStudent = (s, p) => matchOf(p) === s;
  // What saving the pasted row would change for that student (empty fields keep the stored ones).
  function changesOf(p) {
    const s = matchOf(p);
    if (!s) return [];
    const changes = [];
    const diff = (label, from, to) => { if ((from || '') !== (to || '')) changes.push(`${label}: ${from || 'none'} to ${to || 'none'}`); };
    diff('Name', s.full_name, p.full_name);
    diff('Email', s.email, p.email);
    if (p.student_no) diff('Student ID No.', s.student_no, p.student_no);
    if (p.programme) diff('Programme', s.programme, p.programme);
    if (p.note) diff('Note', s.note, p.note);
    return changes;
  }

  // ── Add: one paste box for both ──
  // A class list (rows with emails) adds or updates students; an exam's grade list (numbered exam
  // codes) replaces the exam codes. What was pasted is recognised as it is typed, and previewed.
  function openAddDialog() {
    if (!requirePermission(canManage())) return;
    _pastedStudents = [];
    _pastedCodes = [];
    const ov = overlay('students-add', { onClose: async () => {
      if (!document.getElementById('add-paste')?.value.trim()) return true;
      return saveOrDiscard('What you pasted is not saved yet.', () => document.getElementById('add-save')?.click());
    } });
    ov.title('Add students or exam codes');
    ov.body.innerHTML = `
      <div class="form-group"><label class="form-label" for="add-paste">Paste from EIS</label>
        <textarea id="add-paste" class="add-paste" rows="4" spellcheck="false"></textarea>
        <p class="form-hint">Paste the class list, or a grade list with exam codes, from EIS (a whole page works).</p></div>
      <div id="add-kind" class="add-kind" aria-live="polite"></div>
      <div id="add-preview" class="paste-preview"></div>`;
    ov.foot.innerHTML = `<button class="btn-sm btn-secondary foot-start" type="button" id="add-one"><i class="fa-solid fa-user-plus" style="margin-right:5px"></i>Type one student</button>
      <button class="btn-sm btn-green" type="button" id="add-save" disabled><i class="fa-solid fa-floppy-disk" style="margin-right:5px"></i><span id="add-save-text">Save</span></button>`;
    _codesAdded = false;
    document.getElementById('add-paste').oninput = previewPaste;
    document.getElementById('add-preview').onchange = onPasteChoice;
    document.getElementById('add-save').onclick = () => saveAdd(ov);
    document.getElementById('add-one').onclick = () => { ov.close(); openStudentRecord(null); };
    ov.open();
    setTimeout(() => document.getElementById('add-paste').focus(), 60);
  }

  function previewPaste() {
    const text = document.getElementById('add-paste').value;
    const kind = document.getElementById('add-kind');
    const save = document.getElementById('add-save');
    _pastedStudents = [];
    _pastedCodes = [];
    if (!text.trim()) { kind.innerHTML = ''; document.getElementById('add-preview').innerHTML = ''; save.disabled = true; return; }
    const { students } = parseClassList(text);
    if (students.length) {
      kind.innerHTML = '<span class="add-kind-tag"><i class="fa-solid fa-users" aria-hidden="true"></i>A class list</span>';
      previewStudents(text);
    } else {
      const codes = parseCodes(text);
      kind.innerHTML = codes.length ? '<span class="add-kind-tag"><i class="fa-solid fa-user-secret" aria-hidden="true"></i>Exam Codes</span>' : '';
      previewCodes(text);
    }
    save.disabled = !_pastedStudents.length && !_pastedCodes.length;
    showPasteChoice();
  }

  // Who is taken off the list with the paste: ticked one by one, or all of them at once.
  const pastedOut = () => [...document.querySelectorAll('#add-preview [data-paste-out]:checked')].map(i => i.dataset.pasteOut);
  function onPasteChoice(e) {
    if (e.target.name === 'add-codes-how') {
      _codesAdded = e.target.value === 'add';
      previewCodes(document.getElementById('add-paste').value);
      document.querySelector('[name="add-codes-how"]:checked')?.focus();
    }
    if (e.target.id === 'paste-out-all') document.querySelectorAll('#add-preview [data-paste-out]').forEach(i => { i.checked = e.target.checked; });
    showPasteChoice();
  }
  function showPasteChoice() {
    const out = pastedOut().length, all = document.getElementById('paste-out-all');
    const of = document.querySelectorAll('#add-preview [data-paste-out]').length;
    if (all) { all.checked = out === of; all.indeterminate = out > 0 && out < of; }
    const text = document.getElementById('add-save-text');
    if (text) text.textContent = out ? `Save and remove ${out}` : 'Save';
  }

  // How the Status column sorts.
  const PASTE_ORDER = ['Not in the list', 'New', 'Update', 'No change'];
  function previewStudents(text) {
    const preview = document.getElementById('add-preview');
    const { students, skipped } = parseClassList(text);
    const unique = [...new Map(students.map(s => [s.email, s])).values()];
    _pastedStudents = unique;
    const isExisting = p => !!matchOf(p);
    const added = unique.filter(p => !isExisting(p)).length;
    const missing = unique.length ? EX.data.students.filter(s => !unique.some(p => sameStudent(s, p))) : [];
    const changed = unique.filter(p => changesOf(p).length).length;
    const students_ = n => `${NUMBER.format(n)} student${n === 1 ? '' : 's'}`;
    // One table: first those on the list whom the paste doesn't have (they may have left), each
    // with a tick to remove; then the paste, in its order.
    const row = (s, status, kind, after = '', attrs = '') => `<tr${attrs}><td data-v="${x(s.full_name)}">${x(s.full_name)}<span class="gb-sub"><span class="gb-id">${x(s.student_no)}</span></span></td><td>${x(s.email)}</td>
          <td>${x(s.programme)}</td><td data-f="${x(noteValues(s.note).join('|'))}">${s.note ? `<span class="badge exam-badge-note">${x(s.note)}</span>` : ''}</td>
          <td data-f="${x(status)}" data-v="${PASTE_ORDER.indexOf(status)}"><span class="badge${kind}">${status}</span>${after}</td></tr>`;
    preview.innerHTML = `
      <p class="paste-summary"><strong>${students_(unique.length)}</strong> in the pasted list: ${NUMBER.format(added)} new, ${NUMBER.format(changed)} to update${skipped.length
        ? `, <span class="exam-error">${skipped.length} line${skipped.length === 1 ? '' : 's'} not understood</span>` : ''}.${missing.length
        ? ` <strong>${students_(missing.length)}</strong> on this course ${missing.length === 1 ? 'is' : 'are'} not in it.` : ''}</p>
      <p class="paste-conflicts exam-error"></p>
      ${missing.length > 1 ? `<label class="exam-inline-check"><input type="checkbox" id="paste-out-all">Remove all ${NUMBER.format(missing.length)} who are not in the pasted list (submissions and grades are kept)</label>` : ''}
      <div class="data-table-container"><table class="data-table classlist-table">
        ${ownHeadsHtml(['Student', 'Email', { label: 'Programme', filter: true, blank: 'No programme' }, { label: 'Note', filter: true, blank: 'No note' }, { label: 'Status', filter: true }], unique.length + missing.length)}<tbody>
        ${missing.map(s => row(s, 'Not in the list', ' exam-badge-late', `<label class="exam-inline-check paste-out"><input type="checkbox" data-paste-out="${x(s.id)}" aria-label="Remove ${x(nameOf(s))}">Remove</label>`, ' class="is-missing"')).join('')}
        ${unique.map(s => {
          const changes = changesOf(s);
          return row(s, ...(!isExisting(s) ? ['New', ' exam-badge-graded'] : changes.length ? ['Update', ' exam-badge-submitted'] : ['No change', '']),
            `<div class="paste-issue">${changes.map(c => `<span class="exam-muted">${x(c)}</span>`).join('<br>')}</div>`, ` data-email="${x(s.email)}"`);
        }).join('')}
      </tbody></table></div>
      ${skipped.length ? `<details class="paste-skipped"><summary>Lines not understood</summary><pre>${x(skipped.join('\n'))}</pre></details>` : ''}`;
    checkPaste(unique);
  }

  // The server checks a paste against the other courses: a person keeps one student ID and one
  // email everywhere. Conflicts block the save; a student ID filled in from another course and
  // a name that differs there are shown.
  let _pasteConflicts = 0, _checkSeq = 0;
  async function checkPaste(students) {
    const seq = ++_checkSeq;
    _pasteConflicts = 0;
    if (!students.length) return;
    let issues;
    try {
      issues = await rpc('exam_check_students', { p_sheet: EX.course, p_archive: EX.isArchive,
        p_students: students.map(({ student_no, email, full_name }) => ({ student_no, email, full_name })) });
    } catch { return; } // the save checks again
    if (seq !== _checkSeq) return;
    const byEmail = new Map((issues || []).map(i => [i.email, i]));
    let conflicts = 0;
    document.querySelectorAll('#add-preview tbody tr[data-email]').forEach(tr => {
      const issue = byEmail.get(tr.dataset.email);
      if (!issue) return;
      const notes = [];
      if (issue.conflict) {
        conflicts++;
        tr.classList.add('paste-conflict');
        tr.cells[4].dataset.f += '|Conflict'; // to list these alone
        notes.push(['exam-error', issue.conflict === 'student_id' ? 'This student ID no. has a different email in another course' : 'This email has a different student ID no. in another course']);
      }
      if (issue.student_no_elsewhere) {
        const student = students.find(p => p.email === issue.email);
        if (student) student.student_no = issue.student_no_elsewhere;
        tr.querySelector('.gb-id').textContent = `${issue.student_no_elsewhere} (from another course)`;
      }
      if (issue.name_elsewhere) notes.push(['exam-muted', `Named ${issue.name_elsewhere} in another course`]);
      const box = tr.querySelector('.paste-issue');
      box.innerHTML = [...notes.map(([cls, text]) => `<span class="${cls}">${x(text)}</span>`), box.innerHTML].filter(Boolean).join('<br>');
    });
    _pasteConflicts = conflicts;
    const summary = document.querySelector('#add-preview .paste-conflicts');
    if (summary) summary.innerHTML = conflicts ? `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${conflicts} student${conflicts === 1 ? ' has' : 's have'} a different student ID no. or email in another course. A student keeps the same ID and email in every course: correct the paste (or the other course) before saving.` : '';
  }

  // The exam's grade list: "1.  dCepM  67". From a whole copied page, only the numbered rows
  // after the "Exam Code" header are read; without that header, the longest run of rows
  // numbered 1, 2, 3… A plain column of exam codes, one per line, works too.
  function parseCodes(text) {
    let lines = String(text || '').split(/\r?\n/);
    const header = lines.findIndex(l => /exam\s*code/i.test(l));
    if (header >= 0) lines = lines.slice(header + 1);
    const rows = lines.map(l => l.trim().match(/^(\d+)\.\s*([A-Za-z0-9]{3,16})(?=\s|$)/)).filter(Boolean)
      .map(m => ({ n: Number(m[1]), code: m[2] }));
    let best = [], run = [];
    for (const row of rows) {
      run = row.n === 1 ? [row] : run.length && row.n === run[run.length - 1].n + 1 ? [...run, row] : [];
      if (run.length > best.length) best = run;
    }
    if (best.length) return [...new Set(best.map(r => r.code))];
    const column = lines.map(l => l.trim()).filter(Boolean);
    return column.length && column.every(l => /^[A-Za-z0-9]{3,16}$/.test(l)) ? [...new Set(column)] : [];
  }

  function previewCodes(text) {
    const preview = document.getElementById('add-preview');
    _pastedCodes = text.trim() ? parseCodes(text) : [];
    if (!_pastedCodes.length) {
      preview.innerHTML = '<p class="paste-summary exam-error">Neither students (each needs a name and an email) nor exam codes were found in this text.</p>';
      return;
    }
    const now = EX.data.codes, had = new Set(now), pasted = new Set(_pastedCodes);
    const added = _pastedCodes.filter(c => !had.has(c)).length, gone = _codesAdded ? [] : now.filter(c => !pasted.has(c));
    const codes_ = n => `${NUMBER.format(n)} exam code${n === 1 ? '' : 's'}`;
    const grouped = hasCodeGroups();
    const row = (n, c, status, kind) => `<tr><td data-v="${n || ''}">${n ? `${n}.` : ''}</td><td><span class="exam-code-cell">${x(c)}</span></td>${grouped
      ? `<td data-f="${x(codeGroupOf(c) ? groupLabel(codeGroupOf(c)) : '')}">${codeGroupOf(c) ? `${groupDot(codeGroupOf(c))}${x(groupLabel(codeGroupOf(c)))}` : ''}</td>` : ''}<td><span class="badge${kind}">${status}</span></td></tr>`;
    preview.innerHTML = `<p class="paste-summary"><strong>${codes_(_pastedCodes.length)}</strong> in the pasted list: ${NUMBER.format(added)} new.${gone.length
        ? ` <strong>${codes_(gone.length)}</strong> on this course ${gone.length === 1 ? 'is' : 'are'} not in it and will be removed.` : ''}</p>
      ${now.length ? `<div class="group-who" role="radiogroup" aria-label="How to save them">
        <label><input type="radio" name="add-codes-how" value="replace" ${_codesAdded ? '' : 'checked'}><span>Replace the list</span></label>
        <label><input type="radio" name="add-codes-how" value="add" ${_codesAdded ? 'checked' : ''}><span>Add to the list</span></label></div>` : ''}
      <div class="data-table-container"><table class="data-table">
        ${ownHeadsHtml(['#', 'Exam Code', ...(grouped ? [{ label: 'Group', filter: true, blank: 'No group' }] : []), { label: 'Status', filter: true }], gone.length + _pastedCodes.length)}<tbody>
        ${gone.map(c => row(0, c, 'Will be removed', ' exam-badge-late')).join('')}
        ${_pastedCodes.map((c, i) => row(i + 1, c, ...(had.has(c) ? ['No change', ''] : ['New', ' exam-badge-graded']))).join('')}
      </tbody></table></div>`;
  }

  async function saveAdd(ov) {
    if (!requirePermission(canManage())) return;
    const btn = document.getElementById('add-save');
    if (_pastedStudents.length && _pasteConflicts) {
      toast('Some students have a different student ID no. or email in another course: see the list', 'err');
      document.querySelector('#add-preview .paste-conflicts')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!_pastedStudents.length && !_pastedCodes.length) return;
    // Students already on the list whose details differ: replaced only when asked.
    const replaced = _pastedStudents.filter(p => changesOf(p).length);
    if (replaced.length && !(await confirmDialog(
      `${replaced.length} student${replaced.length === 1 ? ' is' : 's are'} already on the list with different details: ${namesText(replaced.map(matchOf))}. Update them with the pasted details? Their exams, grades and notes are kept.`,
      { title: 'Update Students', okLabel: 'Update', okIcon: 'fa-arrows-rotate' }))) return;
    const lost = _codesAdded ? [] : EX.data.codes.filter(c => !_pastedCodes.includes(c));
    if (_pastedCodes.length && lost.length &&
      !(await confirmDialog(`${countOfKind('codes', lost.length)} ${lost.length === 1 ? 'is' : 'are'} not in the pasted list and will be removed. Submissions made with ${lost.length === 1 ? 'it' : 'them'} are kept.`, { title: 'Replace Exam Codes', okLabel: 'Replace' }))) return;
    btn.disabled = true;
    try {
      // What it did, for the message: counted before the list is the new one.
      let done = 'Exam codes saved';
      if (_pastedStudents.length) {
        const remove = pastedOut();
        const added = _pastedStudents.filter(p => !matchOf(p)).length;
        done = [added && `${added} added`, replaced.length && `${replaced.length} updated`, remove.length && `${remove.length} removed`].filter(Boolean).join(', ');
        done = done ? `Students saved: ${done}` : 'Students saved: nothing had changed';
        await rpc('exam_save_students', { p_sheet: EX.course, p_archive: EX.isArchive, p_students: _pastedStudents, p_remove: remove });
        EX.studentsView = 'students';
      } else {
        const list = _codesAdded ? [...new Set([...EX.data.codes, ..._pastedCodes])] : _pastedCodes;
        await rpc('exam_save_codes', { p_sheet: EX.course, p_archive: EX.isArchive, p_codes: list });
        EX.studentsView = 'codes';
      }
      toast(done, 'ok');
      document.getElementById('add-paste').value = '';
      ov.close();
      await reloadStudentsKeepingPlace();
    } catch (error) {
      toast('Save failed: ' + error.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  // The tab saves as it goes (Add, records and exam codes save at once): Ctrl/Cmd+S has nothing
  // left to do here.
  const saveStudentsSection = async () => true;


  // ════════════════════════════════════════════════════════════════════════
  // After archiving, restoring or deleting a course: its exam data follows
  // ════════════════════════════════════════════════════════════════════════

  // The database functions accept only a real follow-up (the course has moved or is gone) and
  // are safe to repeat, so a failure is kept in this browser and retried the next time an Exams
  // or Students tab opens.
  const PENDING_KEY = 'examPendingFollowUps';
  const readPending = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || []; } catch { return []; } };
  const writePending = list => { try { list.length ? localStorage.setItem(PENDING_KEY, JSON.stringify(list)) : localStorage.removeItem(PENDING_KEY); } catch { } };

  async function tryFollowUp(fn, args, attempts) {
    for (let attempt = 1; ; attempt++) {
      const { error } = await sb.rpc(fn, args);
      if (!error || error.code === 'PGRST202') return null; // done, or no exam functions installed
      if (attempt >= attempts) return error;
      await new Promise(r => setTimeout(r, 600 * attempt));
    }
  }

  async function followUp(fn, args) {
    const error = await tryFollowUp(fn, args, 3);
    if (!error) return true;
    console.error(`${fn} failed:`, error);
    writePending([...readPending(), { fn, args }]);
    toast(`The course's exams and students did not follow yet (${error.message}). This browser retries when you next open an Exams or Students tab.`, 'err');
    return false;
  }

  async function retryPendingFollowUps() {
    const pending = readPending();
    if (!pending.length) return;
    const left = [];
    for (const item of pending) if (await tryFollowUp(item.fn, item.args, 1)) left.push(item);
    writePending(left);
    if (left.length < pending.length) toast('Exam data from an earlier course move is now in place', 'ok');
  }

  const followExamMove = (oldName, fromArchive, newName) =>
    followUp('exam_move_course', { p_name: oldName, p_from_archive: fromArchive, p_new_name: newName });
  const followExamDelete = (name, isArchive) =>
    followUp('exam_delete_course', { p_name: name, p_archive: isArchive });


  // ── Formatting ──
  // Numbers as this computer's settings write them (1,000.5, 1.000,5 or 1 000,5): to a tenth, and
  // points to a hundredth (pts). Fields and attributes keep plain numbers.
  const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const NUMBER_2 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  function fmt(value) {
    const n = Number(value);
    return Number.isFinite(n) ? NUMBER.format(Math.round(n * 10) / 10) : '';
  }
  function formatWhen(iso) {
    return iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  }
  // A date without a time (an exam whose time is not set).
  function formatDate(iso) {
    return iso ? new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }
  // The exams list's date: "Wed 11 Nov, 13:40" (the year too when it is not this one).
  function listWhen(iso, dateOnly = false) {
    const d = new Date(iso);
    return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
      ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit' }) }).replace(/^(\w+),/, '$1');
  }
  // "12 Jun, 14:05" in a list; the year too when it is not this one.
  function formatShortWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  }
  const formatTime = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  // 45 → "45 s", 100 → "1 min 40 s", 3900 → "1 h 5 min".
  function formatSeconds(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
    return `${Math.floor(s / 3600)} h${Math.floor(s % 3600 / 60) ? ` ${Math.floor(s % 3600 / 60)} min` : ''}`;
  }
  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${Math.round(n / 1024)} KB`;
    return `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
  }
  // ISO instant → the datetime-local input's local "YYYY-MM-DDTHH:MM".
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // For course-editor.js's section loader, Save and course moves.
  // For course-editor.js: leaving the grading page (another course, tab or Settings) asks first.
  const examLeaveGrading = () => (onGradingPage() ? confirmLeaveGrading() : Promise.resolve(true));
  const examGradingBack = () => leaveGradingPage();
  const examLeaveSettings = () => leaveExamSettings();

  // For js/course-uploads.js, whose lists and dialogs look and work as the ones here.
  const ExamTools = { overlay, showInfo, jsonListHtml, deviceFacts, factsHtml, fillPlaces, describeAgent, sortRows, nextSort, sortHeadHtml, ariaSort,
    searchFinds, foldText, headFilters, FILTERED, filterHeadHtml, noMatchHtml, ownHeadsHtml, subFlagHtml, groupLabel, groupStyle, byGroupName, countOf,
    copyEmails, saveBlob, fileSafe, titleCase, formatWhen, formatShortWhen, formatSeconds, formatBytes };

  Object.assign(window, { loadExamsSection, saveExamsSection, loadStudentsSection, saveStudentsSection, followExamMove, followExamDelete,
    examGradingLinks, applyGradingLocks, followGradingKeys, examDraftOpen, examLeaveGrading, examGradingBack, examLeaveSettings, ExamTools });
})();
