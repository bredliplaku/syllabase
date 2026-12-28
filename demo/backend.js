// Syllabase's demo: a stand-in for its database, inside the visitor's own browser.
// Every person, course, exam and file here is invented (sample.js). The site's own files run
// unchanged against it (demo.js loads them), nothing is ever sent anywhere, and "Start again"
// brings the first sample back. No library and no build step.
(() => {
    'use strict';

    // --- What the demo keeps, apart from the real Syllabase on the same website ---
    const PREFIX = 'syllabase-demo:', VERSION = '1', FILES = 'syllabase-demo';
    const MAX_AGE = 3 * 24 * 3600 * 1000; // The sample's dates follow the day, so an old one is made afresh.
    const here = new URL('./', document.currentScript.src).href;
    const { build, week, copy, iso, mail, slug, PASSWORD, PRACTICE, CLASS_QUIZ, LECTURERS, ASSISTANT, STUDENT } = window.SyllabaseSample;
    function own(name) {
        const memory = new Map();
        const disk = (() => {
            try {
                const s = window[name];
                s.setItem(`${PREFIX}try`, '1');
                s.removeItem(`${PREFIX}try`);
                return s;
            } catch {
                return { getItem: k => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => { memory.set(k, String(v)); }, removeItem: k => { memory.delete(k); }, key: i => [...memory.keys()][i] ?? null, get length() { return memory.size; } };
            }
        })();
        // The pages see a store of their own: the same calls, every key under the demo's prefix.
        const app = `${PREFIX}app:`;
        const keys = () => Array.from({ length: disk.length }, (_, i) => disk.key(i)).filter(k => k?.startsWith(app)).map(k => k.slice(app.length));
        const api = {
            getItem: k => disk.getItem(app + k), setItem: (k, v) => { disk.setItem(app + k, String(v)); }, removeItem: k => { disk.removeItem(app + k); },
            clear: () => keys().forEach(k => disk.removeItem(app + k)), key: i => keys()[i] ?? null
        };
        const store = new Proxy({}, {
            get: (_, k) => (k === 'length' ? keys().length : k in api ? api[k] : typeof k === 'string' ? api.getItem(k) ?? undefined : undefined),
            set: (_, k, v) => { api.setItem(k, v); return true; },
            deleteProperty: (_, k) => { api.removeItem(k); return true; },
            has: (_, k) => typeof k === 'string' && api.getItem(k) !== null,
            ownKeys: () => keys(),
            getOwnPropertyDescriptor: (_, k) => (typeof k === 'string' && api.getItem(k) !== null ? { value: api.getItem(k), enumerable: true, configurable: true, writable: true } : undefined)
        });
        Object.defineProperty(window, name, { value: store, configurable: true });
        return { disk, app, api };
    }
    const local = own('localStorage'), tab = own('sessionStorage'), disk = local.disk;

    // Changes made in another tab reach the page under its own names, and the real site's never do.
    const listen = window.addEventListener.bind(window);
    window.addEventListener = (type, fn, options) => {
        if (type !== 'storage' || !fn) return listen(type, fn, options);
        return listen(type, event => { if (event.key?.startsWith(local.app)) fn({ key: event.key.slice(local.app.length), newValue: event.newValue, oldValue: event.oldValue }); }, options);
    };

    // --- The people a visitor can be ---
    const face = name => `${here}faces/${slug(name)}.svg`;
    const PEOPLE = Object.fromEntries([
        ['lecturer', LECTURERS[0].name, 'Lecturer', 'Build course pages, set exams, grade, collect files'],
        ['student', STUDENT, 'Student', 'Open your courses, take the open quiz, hand in a report'],
        ['admin', LECTURERS[2].name, 'Administrator', 'Everything: courses, programmes, accounts, the timetable'],
        ['assistant', ASSISTANT, 'Teaching assistant', 'Add materials and grade in one course']
    ].map(([key, name, label, does]) => [key, { key, name, email: mail(name), label, does }]));

    // --- The sample, and what the visitor changed in it ---
    let db = null, stamp = '';
    function save() {
        stamp = `${Date.now()}-${Math.random()}`;
        try { disk.setItem(`${PREFIX}data`, JSON.stringify(db)); disk.setItem(`${PREFIX}stamp`, stamp); }
        catch { say('This browser has no more room for the demo. What you add now is gone after a reload.'); }
    }
    function load() {
        const kept = disk.getItem(`${PREFIX}stamp`);
        if (db && kept === stamp) return;
        const made = Number(disk.getItem(`${PREFIX}made`));
        if (disk.getItem(`${PREFIX}version`) === VERSION && Date.now() - made < MAX_AGE) {
            try { db = JSON.parse(disk.getItem(`${PREFIX}data`)); stamp = kept || ''; } catch { db = null; }
        } else db = null;
        if (!db?.rows) {
            db = build(here);
            try { disk.setItem(`${PREFIX}version`, VERSION); disk.setItem(`${PREFIX}made`, String(Date.now())); } catch { }
            save();
        }
        // Two quizzes are always open: their time moves along while the visitor is not taking them.
        for (const quiz of db.exams.filter(e => [PRACTICE, CLASS_QUIZ].includes(e.id))) if (quiz.starts_at && quiz.duration_minutes && !quiz.moved && Date.now() > Date.parse(quiz.starts_at) + (quiz.duration_minutes - 30) * 60000 && !db.attempts.some(a => a.exam_id === quiz.id && !a.sample && !submissionOf(quiz, a.who))) {
            quiz.starts_at = iso(Date.now() - 5 * 60000);
            save();
        }
    }
    function restart() {
        const drop = store => Array.from({ length: store.length }, (_, i) => store.key(i)).filter(k => k?.startsWith(PREFIX)).forEach(k => store.removeItem(k));
        const theme = local.api.getItem('theme-preference');
        drop(disk); drop(tab.disk);
        if (theme) local.api.setItem('theme-preference', theme);
        db = null;
        return window.caches ? caches.delete(FILES).catch(() => { }) : Promise.resolve();
    }

    // --- Files a visitor adds: kept by this browser, never sent ---
    const held = new Map(), fileUrl = path => `${here}kept/${path}`;
    const files = {
        async put(path, blob) { held.set(path, blob); try { await (await caches.open(FILES)).put(fileUrl(path), new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } })); } catch { } },
        async get(path) {
            if (held.has(path)) return held.get(path);
            try { const kept = await (await caches.open(FILES)).match(fileUrl(path)); if (kept) return kept.blob(); } catch { }
            const f = db.uploads.find(u => u.path === path);
            return f ? window.DemoFiles.make(f.name, 'Beam report', [f.student_name, '', 'We loaded a beam at five points and measured how far it bends.', 'The more load, the more it bends: twice the load, twice the bend.', '', 'This is a sample file of the Syllabase demo.']) : null;
        },
        async drop(path) { held.delete(path); try { await (await caches.open(FILES)).delete(fileUrl(path)); } catch { } }
    };
    const dataUrl = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
    const blobOf = url => { const [, mime, data] = /^data:([^;,]*)[^,]*,(.*)$/s.exec(url) || [], raw = atob(data || ''); return new Blob([Uint8Array.from(raw, c => c.charCodeAt(0))], { type: mime }); };

    // --- Who is signed in, kept as the real sign-in is ---
    const KEY = 'sb-sreqxyznaymvksygradu-auth-token';
    const session = () => { try { return JSON.parse(local.api.getItem(KEY)); } catch { return null; } };
    const me = () => { const email = session()?.user?.email; return email ? { email, name: session().user.user_metadata.full_name } : null; };
    const listeners = [];
    function signIn(person) {
        const user = { id: `demo-${slug(person.name)}`, email: person.email, user_metadata: { full_name: person.name, avatar_url: face(person.name) } };
        local.api.setItem(KEY, JSON.stringify({ access_token: 'demo', refresh_token: 'demo', token_type: 'bearer', expires_in: 9e6, expires_at: Math.round(Date.now() / 1000) + 9e6, user }));
        local.api.setItem(`${KEY}-last-used`, String(Date.now()));
        local.api.removeItem('account'); local.api.removeItem('account_ask');
        // The editor opens on a course rather than on an empty page.
        const last = 'admin_last_course', course = JSON.stringify(['Statics', false]);
        if (!local.api.getItem(last)) { local.api.setItem(last, course); local.api.setItem('admin_last_tab', 'modules'); }
    }
    if (me()) local.api.setItem(`${KEY}-last-used`, String(Date.now()));

    // --- Small helpers ---
    const now = () => Date.now(), low = s => String(s ?? '').trim().toLowerCase(), text = s => String(s ?? '').trim();
    const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ (Math.random() * 16) >> (c / 4)).toString(16)));
    const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v), list = v => (Array.isArray(v) ? v : []);
    const fail = (message, more = {}) => { throw Object.assign(new Error(message), { code: 'P0001', ...more }); };
    const say = detail => window.dispatchEvent(new CustomEvent('demo:say', { detail }));
    const hash = s => { let a = 0x811c9dc5, b = 0x9e3779b9; for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b ^ a, 2246822519); } return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'); };
    const same = (r, sheet, archive) => r.sheet_name === sheet && !!r.is_archive === !!archive;
    const meta = (sheet, archive, key) => db.rows.find(r => r.type === 'metadata' && r.b === key && same(r, sheet, archive))?.c || null;
    const account = email => db.accounts.find(a => low(a.email) === low(email));
    const shownName = a => a.custom_name || a.name || a.email;
    const isAdmin = a => a?.role === 'admin';
    const assigned = (a, sheet, archive) => !!a?.assignments.some(x => same(x, sheet, archive));
    const teachers = (sheet, archive) => db.accounts.filter(a => a.role !== 'student' && assigned(a, sheet, archive));
    const courseKeys = () => [...new Map(db.rows.filter(r => r.type === 'metadata').map(r => [`${r.sheet_name}|${!!r.is_archive}`, { sheet_name: r.sheet_name, is_archive: !!r.is_archive }])).values()];

    // Who may do what in a course: 'manage' (its lecturers and administrators) or 'grade' (assistants).
    function access(sheet, archive, manage = false) {
        const a = account(me()?.email);
        const level = isAdmin(a) || (a?.role === 'lecturer' && assigned(a, sheet, archive)) ? 'manage' : a?.role === 'student' && assigned(a, sheet, archive) ? 'grade' : '';
        if (!level) fail('You do not have access to this course', { code: '42501' });
        if (manage && level !== 'manage') fail('Only the course\'s lecturers can do this', { code: '42501' });
        return level;
    }
    const adminOnly = () => { if (!isAdmin(account(me()?.email))) fail('Only administrators can do this', { code: '42501' }); };

    // --- Recently deleted: kept to be put back ---
    const PLAIN = q => String(q.prompt || q.template || 'Question').replace(/[*_$~^\\{}]/g, '').slice(0, 90);
    function bin(kind, sheet, archive, items, data, more = {}) {
        if (!items.length) return;
        const n = db.next++;
        db.bin.unshift({ key: `b${n}`, ids: [n], kind, count: items.length, items: items.slice(0, 20), sheet_name: sheet, is_archive: !!archive, deleted_at: iso(now()), deleted_by: me()?.email || '', data: copy(data), ...more });
        db.bin.length = Math.min(db.bin.length, 60);
    }
    const inOrder = c => db.rows.filter(r => same(r, c.sheet_name, c.is_archive)).sort((a, b) => a.row_index - b.row_index);
    const backIn = (all, d) => { const out = [...all]; d.questions.forEach((q, i) => out.splice(d.at[i], 0, q)); return out; };
    const rowLabel = r => ({ module: r.c, project: r.c, material: r.c, project_file: r.c, group_file: r.c, announcement: r.e, button: r.b, metadata: r.b }[r.type] || r.b || r.c || '');

    // === Exams: the same rules as the real database's functions ==============================
    const examOf = i => db.exams.find(e => e.id === i) || fail('This exam no longer exists');
    const studentKey = s => s.student_no || s.email;
    const maxOf = q => (q.type === 'text_only' ? 0 : Number(q.points) >= 0 && q.points !== '' && q.points != null ? Number(q.points) : 1);
    const sittings = e => list(e.group_plan?.sittings);
    const groupIn = (e, group) => { const s = sittings(e); return !s.length ? '' : (s.find(x => x.group === group) || s.find(x => x.group === e.group_plan.others) || s[0]).group; };
    const sittingOf = (e, s) => groupIn(e, e.group_plan?.moves?.[s.id] || s.group_name);
    const startOf = (e, group) => { const at = sittings(e).find(x => x.group === group)?.starts_at || e.starts_at; return at ? Date.parse(at) : NaN; };
    const endOf = (e, group) => startOf(e, group) + (e.duration_minutes ? e.duration_minutes * 60000 : NaN);
    const lastEnd = e => Math.max(Date.parse(e.starts_at || ''), ...sittings(e).map(x => Date.parse(x.starts_at))) + (e.duration_minutes ? e.duration_minutes * 60000 : NaN);
    const isoOr = t => (Number.isFinite(t) ? iso(t) : null);
    const openSitting = e => { if (!sittings(e).length) return now() >= Date.parse(e.starts_at || '') && now() < lastEnd(e) ? '' : null; return sittings(e).find(x => now() >= Date.parse(x.starts_at) && now() < Date.parse(x.starts_at) + e.duration_minutes * 60000)?.group ?? null; };
    const isOpen = e => !!e.visible && e.questions.length > 0 && openSitting(e) !== null;
    const isOpenFor = (e, group) => !!e.visible && e.questions.length > 0 && now() >= startOf(e, group) && now() < endOf(e, group);
    const only = e => e.group_plan?.only || '';
    const takes = (e, s) => !only(e) || s.group_name === only(e);
    const groupLabel = g => (/^[\p{L}\p{N}]{1,3}$/u.test(text(g)) ? `Group ${text(g)}` : text(g));
    const roll = (sheet, archive) => db.students.filter(s => same(s, sheet, archive)).sort((a, b) => a.list_order - b.list_order || a.full_name.localeCompare(b.full_name));
    const codesOf = (sheet, archive) => db.codes.filter(c => same(c, sheet, archive)).sort((a, b) => a.list_order - b.list_order);
    const whoStudent = (e, who) => db.students.find(s => same(s, e.sheet_name, e.is_archive) && studentKey(s) === who);
    const whoSitting = (e, who) => (!sittings(e).length ? '' : who.startsWith('code:') ? groupIn(e, codesOf(e.sheet_name, e.is_archive).find(c => c.code === who.slice(5))?.group_name) : groupIn(e, (s => s && (e.group_plan.moves?.[s.id] || s.group_name))(whoStudent(e, who))));
    const submissionOf = (e, who) => db.submissions.find(s => s.exam_id === e.id && (who.startsWith('code:') ? s.exam_code === who.slice(5) : !s.exam_code && s.student_no === who));
    const handedIn = (e, who) => { const s = submissionOf(e, who); return s && s.source !== 'manual' ? s : null; };
    const attemptOf = (e, who) => db.attempts.find(a => a.exam_id === e.id && a.who === who);
    const settingsOf = s => ({ watermark: true, date_only: s?.date_only === true, leave: s?.leave === 'record' ? 'record' : 'cooldown', cooldown_seconds: Number.isFinite(s?.cooldown_seconds) ? Math.min(300, Math.max(5, Math.round(s.cooldown_seconds))) : 15, clipboard: s?.clipboard !== false });
    const summary = e => ({ id: e.id, label: e.label, type: e.type, starts_at: e.starts_at, duration_minutes: e.duration_minutes, ends_at: isoOr(lastEnd(e)), hall: e.hall, weight: e.weight, base: e.base, sign_in: e.sign_in, shuffle_questions: e.shuffle_questions,
        settings: settingsOf(e.settings), has_password: !!e.password, question_count: e.questions.length, is_open: isOpen(e), results_published: e.results_published, sheet_name: e.sheet_name,
        course_code: meta(e.sheet_name, e.is_archive, 'code'), course_title: meta(e.sheet_name, e.is_archive, 'title'), course_colours: meta(e.sheet_name, e.is_archive, 'theme_colours'), for_group: only(e) || null });
    const summaryFor = (e, group) => ({ ...summary(e), ...(sittings(e).length ? { starts_at: isoOr(startOf(e, group)), ends_at: isoOr(endOf(e, group)), hall: sittings(e).find(x => x.group === group)?.hall || e.hall, is_open: isOpenFor(e, group), group } : {}) });

    // Questions, and those drawn from a course's pool: each student their own.
    const courseBase = sheet => String(sheet || '').replace(/_(Fall|Spring|Summer)(\d{4})?$/, '');
    const poolOf = sheet => db.pools[courseBase(sheet)] || [];
    const hasPool = questions => list(questions).some(q => q.type === 'pool');
    const withIds = questions => { const seen = new Set(); return list(questions).map(q => { if (!/^[A-Za-z0-9_-]{4,40}$/.test(q.id || '') || seen.has(q.id)) q = { ...q, id: uuid().replace(/-/g, '').slice(0, 12) }; seen.add(q.id); return q; }); };
    const forStudents = questions => list(questions).map(({ correct_answers, accepted_answers, answer, tolerance, explanation, pool, module, apart, ...q }) => q);
    const version = questions => hash(JSON.stringify(forStudents(questions)));
    const candidates = (item, pool) => pool.filter(q => q.id && q.type && !['pool', 'text_only'].includes(q.type) && (!list(item.modules).length || item.modules.includes(q.module || '')) && (!list(item.kinds).length || item.kinds.includes(q.type)) && !list(item.exclude).includes(q.id));
    const unit = q => q.apart || `id:${q.id}`;
    function draw(e, who, old) {
        if (!hasPool(e.questions)) return null;
        const pool = poolOf(e.sheet_name), seed = `${e.id}:${who}:${attemptOf(e, who)?.paper || 0}`, items = e.questions.filter(q => q.type === 'pool' && q.id);
        const options = Object.fromEntries(items.map(item => [item.id, candidates(item, pool).map(q => ({ q, kept: list(old?.[item.id]).findIndex(o => o.id === q.id), by: hash(`${seed}:${item.id}:${q.id}`) }))
            .sort((a, b) => (a.kept < 0 ? 1e6 : a.kept) - (b.kept < 0 ? 1e6 : b.kept) || (a.by < b.by ? -1 : 1)).map(o => o.q)]));
        const owner = new Map(); // a question (or a linked pair) goes to one place only
        const place = (item, tried) => { for (const q of options[item]) { const u = unit(q); if (tried.has(u)) continue; tried.add(u); const has = owner.get(u); if (!has || (has.item !== item && place(has.item, tried))) { owner.set(u, { item, q }); return true; } } return false; };
        items.forEach(item => { for (let n = Math.min(100, Math.max(0, Math.floor(Number(item.count ?? 1)))); n > 0; n--) place(item.id, new Set([...owner].filter(([, o]) => o.item === item.id).map(([u]) => u))); });
        return Object.fromEntries(items.map(item => [item.id, options[item.id].filter(q => { const o = owner.get(unit(q)); return o?.item === item.id && o.q.id === q.id; })]));
    }
    const drawn = (questions, draws) => (!hasPool(questions) ? questions : questions.flatMap(t => (t.type !== 'pool' ? [t] : list(draws?.[t.id]).map(({ module, apart, points, ...c }) => ({ ...c, id: `${t.id}-${c.id}`, points: maxOf(t), pool: { item: t.id, id: c.id, module: module || '' } })))));
    function paper(e, who) {
        if (!hasPool(e.questions)) return e.questions;
        const a = attemptOf(e, who), draws = draw(e, who, a?.draws);
        if (a) a.draws = draws;
        return drawn(e.questions, draws);
    }
    const idsOf = questions => list(questions).map(q => q.id || '');
    function moveAnswers(answers, from, questions) { // by question, where the exam changed meanwhile
        if (!isObject(answers) || !Array.isArray(from)) return answers || {};
        const to = idsOf(questions), out = {}, removed = { ...(answers._removed || {}) };
        for (const [k, v] of Object.entries(answers)) {
            const m = /^ans-(\d+)(_metadata)?$/.exec(k);
            if (!m) { if (k !== '_removed') out[k] = v; continue; }
            const qid = from[m[1] - 1];
            if (!qid) { out[k] = v; continue; }
            const j = to.indexOf(qid);
            if (j >= 0) out[`ans-${j + 1}${m[2] || ''}`] = v; else if (!m[2]) removed[qid] = v;
        }
        if (Object.keys(removed).length) out._removed = removed;
        return out;
    }
    function moveGrades(grades, before, after) {
        if (!isObject(grades?.questionGrades)) return grades;
        const from = idsOf(before), to = idsOf(after), out = {};
        for (const [k, v] of Object.entries(grades.questionGrades)) {
            const n = Number(/^q-(\d+)$/.exec(k)?.[1]), j = to.indexOf(from[n - 1]);
            if (!from[n - 1]) { out[k] = v; continue; }
            if (j < 0) continue;
            const was = maxOf(before[n - 1]), is = maxOf(after[j]);
            out[`q-${j + 1}`] = typeof v.points === 'number' && was !== is && was > 0 ? { ...v, points: Math.min(is, Math.max(0, Math.round(v.points * is / was * 100) / 100)) } : v;
        }
        const total = Object.entries(out).reduce((n, [, g]) => n + (typeof g.points === 'number' ? g.points : 0), 0), max = after.reduce((n, q) => n + maxOf(q), 0);
        return { ...grades, questionGrades: out, totalScore: total.toFixed(1), maxScore: max, percentage: `${(max ? total / max * 100 : 0).toFixed(1)}%` };
    }
    const complete = (grades, questions) => questions.every((q, i) => q.type === 'text_only' || typeof grades?.questionGrades?.[`q-${i + 1}`]?.points === 'number');

    // Time is up: what was written so far is handed in, as the real one does by itself.
    function finalize(e, grace = 120000) {
        if (!e.questions.length || !(now() > lastEnd(e) + grace || sittings(e).length)) return;
        db.attempts.filter(a => a.exam_id === e.id && !submissionOf(e, a.who)).forEach(a => {
            const end = endOf(e, whoSitting(e, a.who));
            if (!(now() > end + grace) || (a.returned_at && Date.parse(a.returned_at) > end)) return;
            const draws = a.draws || draw(e, a.who, null), questions = drawn(e.questions, draws), live = a.draft?.integrity || {}, s = whoStudent(e, a.who), code = a.who.startsWith('code:') ? a.who.slice(5) : null;
            db.submissions.push({ id: uuid(), exam_id: e.id, student_id: s?.id || null, student_no: code ? '' : a.who, student_name: s?.full_name || '', student_email: s?.email || '', exam_code: code, submitted_at: iso(end), answers: moveAnswers(a.draft?.answers, a.draft?.question_ids, questions), fingerprint: {},
                activity: { count: Math.round(live.count || 0), total_seconds: Math.round(live.total || 0), leaves: live.leaves || [], cooldown: settingsOf(e.settings).leave === 'cooldown', cooldown_seconds_total: Math.round(live.cooldownTotal || 0) }, network: a.network, auto_submitted: true, late: false, status: 'submitted', grades: null, graded_at: null, source: 'online', delivery: { by: 'server', draft_at: a.draft_at, last_online: a.last_seen }, draws });
        });
    }
    const finalizeCourse = (sheet, archive) => db.exams.filter(e => same(e, sheet, archive)).forEach(e => finalize(e));

    // A student ID's sign-in opens one exam; the demo's own person counts as the Google sign-in.
    const sessionOf = token => { const s = token && db.sessions[token]; return s && Date.parse(s.expires_at) > now() ? s : null; };
    const mine = token => { const s = sessionOf(token); if (s?.kind === 'student') { const m = db.students.find(x => x.id === s.student_id); return m ? db.students.filter(x => x.id === m.id || (m.student_no && x.student_no === m.student_no)) : []; } const email = me()?.email; return email ? db.students.filter(x => x.email === low(email)) : []; };
    function examStudent(e, token) {
        const all = mine(token).filter(s => same(s, e.sheet_name, e.is_archive)), s = sessionOf(token);
        const found = e.sign_in === 'google' ? !token && all[0] : e.sign_in === 'student_id' ? all.find(x => x.id === s?.student_id && s.exam_id === e.id) : null;
        if (found) return found;
        if (all.length) fail(e.sign_in === 'google' ? 'This exam needs your Google account: sign out, then sign in with Google' : s ? 'You signed in with another exam\'s password. To take this exam, sign out, then sign in with your student ID no. and this exam\'s password' : 'This exam needs your student ID no. and the exam\'s password', { code: '42501' });
        fail('You are not on this course\'s class list', { code: '42501' });
    }
    function claim(e, who, device) {
        if (!text(device)) fail('Reload the page and try again');
        let a = attemptOf(e, who);
        if (!a) db.attempts.push(a = { exam_id: e.id, who, device, draft: null, draft_at: null, draws: null, paper: 0, returned: [], returned_at: null, move_allowed_at: null, network: [] });
        Object.assign(a, { device, last_seen: iso(now()), sample: false });
        if (a.network[0]) Object.assign(a.network[0], { last: iso(now()), calls: a.network[0].calls + 1 });
        else a.network.push({ ip: '10.0.4.77', device, agent: navigator.userAgent, first: iso(now()), last: iso(now()), calls: 1 });
        return a;
    }
    const whoTaking = (e, token) => { if (e.sign_in !== 'anonymous') return studentKey(examStudent(e, token)); const s = sessionOf(token); if (s?.kind !== 'anonymous' || s.exam_id !== e.id) fail('Your exam session has expired', { code: '42501' }); return `code:${s.code}`; };
    function given(e, who, more) {
        const a = attemptOf(e, who), questions = paper(e, who);
        a.key = `k${uuid()}`;
        return { ...summaryFor(e, whoSitting(e, who)), questions: forStudents(questions), version: version(questions), submit_key: a.key, server_now: iso(now()), ...more };
    }
    function receive(e, who, p, s) {
        const end = endOf(e, whoSitting(e, who)), old = submissionOf(e, who);
        if (!(now() >= startOf(e, whoSitting(e, who)))) fail('This exam is not open');
        if (now() > end + 864e5) fail('This exam has closed. Keep your backup file and contact your lecturer.');
        const replaceable = old && old.source === 'online' && old.delivery?.by === 'server' && old.status !== 'graded' && !old.grades;
        if (old && old.source !== 'manual' && !replaceable) fail(s ? 'You have already submitted this exam' : 'This exam code has already submitted the exam');
        const a = claim(e, who, p.device || 'demo'), draws = a.draws || draw(e, who, null), late = now() > end + 60000;
        const made = { exam_id: e.id, student_id: s?.id || null, student_no: s ? who : '', student_name: s?.full_name || '', student_email: s?.email || '', exam_code: s ? null : who.slice(5), submitted_at: iso(now()), answers: moveAnswers(p.answers, p.question_ids, drawn(e.questions, draws)), fingerprint: p.fingerprint || {}, activity: p.activity || {},
            network: a.network, auto_submitted: !!p.auto_submitted, late, status: 'submitted', grades: null, graded_at: null, source: 'online', delivery: late ? { last_online: a.last_seen, collected_at: p.collected_at } : null, draws };
        if (old) Object.assign(old, made); else db.submissions.push({ id: uuid(), ...made });
        a.key = null;
        return { submitted_at: iso(now()) };
    }
    const fileList = (e, sub) => db.examFiles?.filter(u => u.exam_id === e.id && u.path && u.at && (!sub || u.who === (sub.exam_code ? `code:${sub.exam_code}` : sub.student_no))) || [];
    async function pictures(questions) {
        const ids = [...new Set((JSON.stringify(questions).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || []).filter(i => db.images[i]))], out = {};
        for (const i of ids) { const blob = await files.get(`image/${i}`); if (blob) out[i] = await dataUrl(blob); }
        return out;
    }
    const cleanPlan = p => { if (!isObject(p)) return null; if (text(p.only)) return { sittings: [], moves: {}, only: text(p.only) }; const seen = new Set(); return { sittings: list(p.sittings).filter(x => text(x?.group) && Number.isFinite(Date.parse(x.starts_at)) && !seen.has(text(x.group)) && seen.add(text(x.group))).map(x => ({ group: text(x.group), starts_at: iso(Date.parse(x.starts_at)), hall: text(x.hall) })), ...(text(p.others) ? { others: text(p.others) } : {}), moves: Object.fromEntries(Object.entries(p.moves || {}).filter(([, g]) => text(g))) }; };
    const dropSubmission = (sub, e) => { db.submissions = db.submissions.filter(s => s !== sub); return e; };
    const submissionById = i => db.submissions.find(s => s.id === i) || fail('This submission no longer exists');

    // === Files students hand in ===============================================================
    const boxRow = i => db.rows.find(r => r.i === 'upload' && r.h === i);
    const rulesOf = r => { let v = {}; try { v = JSON.parse(r.j) || {}; } catch { } return { files: 1, types: [], max_mb: 50, opens: null, due: null, late: false, again: true, times: null, keep: null, name_mode: 'keep', name: '', ...v }; };
    const parentOf = r => db.rows.filter(x => x.type === 'project' && same(x, r.sheet_name, r.is_archive) && x.row_index < r.row_index).sort((a, b) => b.row_index - a.row_index)[0]?.c || '';
    const boxState = rules => (rules.opens && now() < Date.parse(rules.opens) ? 'early' : !rules.due || now() < Date.parse(rules.due) ? 'open' : rules.late ? 'late' : 'closed');
    function formatName(format, { s, box, slot, own: words }) {
        const clean = t => String(t || '').replace(/[\\/:*?"<>|{}\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim(), d = new Date(), spaces = /\s/.test(format);
        const parts = { id: s.student_no, name: s.full_name, fullname: s.full_name, surname: s.full_name.split(' ').pop(), group: s.group_name, course: meta(box.sheet_name, box.is_archive, 'code') || box.sheet_name, title: box.c, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, number: String(slot), own: words };
        return clean(format.replace(/\{(\w+)\}/g, (m, k) => { const t = clean(parts[k.toLowerCase()] ?? m); return spaces ? t : t.replace(/ /g, '_'); })).replace(/_{2,}/g, '_').replace(/-{2,}/g, '-').replace(/^[ _.-]+|[ _.-]+$/g, '');
    }
    function hander(box) { // who this visitor is to a box: a student of the course, or somebody who teaches it
        const email = me()?.email, s = email && db.students.find(x => same(x, box.sheet_name, box.is_archive) && x.email === low(email)), a = account(email);
        const staff = !s && a && (isAdmin(a) || assigned(a, box.sheet_name, box.is_archive)) ? a.role : null;
        return { email, s: s || (staff ? { id: `test-${a.id}`, student_no: '', full_name: shownName(a), email: a.email, group_name: '' } : null), listed: !!s, staff };
    }
    const stored = f => f.at && f.path;
    const inBoxes = (p, f) => same(f, p.p_sheet, p.p_archive) && (!p.p_boxes || p.p_boxes.includes(f.box));
    const forgetFile = path => { const f = db.uploads.find(u => u.path === path) || db.examFiles?.find(u => u.path === path); if (f) Object.assign(f, { path: null, deleted_at: iso(now()), deleted_by: f.newer ? '' : me()?.email || '' }); };

    // === Every database step the pages ask for ================================================
    const personRow = a => ({ ...a, display_name: shownName(a), photo: a.custom_photo || a.photo, site: { id: a.id, hostname: a.website ? new URL(a.website).hostname : null, base_path: a.website ? new URL(a.website).pathname : null } });
    const siteRows = (a, archive, sheet) => db.rows.filter(r => !!r.is_archive === !!archive && assigned(a, r.sheet_name, archive) && (sheet ? r.sheet_name === sheet : r.type === 'metadata'));
    const lecturerRows = (sheet, archive) => teachers(sheet, archive).map(a => ({ sheet_name: sheet, is_archive: !!archive, name: shownName(a), photo: a.custom_photo || a.photo || '', email: a.email }));
    const carry = (from, archive, to) => { // a course's whole content to a new name, in or out of the archive
        [db.rows, db.students, db.codes, db.exams, db.uploads].forEach(all => all.filter(r => same(r, from, archive)).forEach(r => { r.sheet_name = to; r.is_archive = !archive; }));
        db.accounts.forEach(a => a.assignments.filter(x => same(x, from, archive)).forEach(x => { x.sheet_name = to; x.is_archive = !archive; }));
    };
    const rpc = {
        // Courses, lecturers and programmes
        teaching_directory: () => ({
            lecturers: db.accounts.filter(a => a.role !== 'student' && a.assignments.some(x => !x.is_archive)).map(a => ({ id: a.id, name: shownName(a), photo: a.custom_photo || a.photo || '', slug: a.email.split('@')[0].replace(/[^a-z0-9]/g, ''), website: a.website || '' })),
            courses: courseKeys().map(c => ({ ...c, ...Object.fromEntries(['code', 'title', 'semester', 'year', 'theme_colours', 'header_decoration', 'programmes'].map(k => [k, meta(c.sheet_name, c.is_archive, k) || ''])), lecturers: teachers(c.sheet_name, c.is_archive).map(a => a.id) })),
            programmes: db.programmes
        }),
        teaching_programmes: () => db.programmes,
        teaching_resolve_lecturer: ({ p_id }) => { const a = db.accounts.find(x => x.id === p_id); return a && a.role !== 'student' ? { id: a.id, display_name: shownName(a), hostname: location.hostname, base_path: a.website ? new URL(a.website).pathname : '/' } : null; },
        teaching_resolve_site: () => null,
        teaching_site_rows: p => (p.p_offset ? [] : siteRows(db.accounts.find(a => a.id === p.p_site_id), p.p_archive, p.p_sheet_name)),
        teaching_central_rows: p => (p.p_offset ? [] : siteRows(db.accounts.find(a => a.central_owner), p.p_archive, p.p_sheet_name)),
        teaching_lecturers: ({ p_sheet_name, p_archive } = {}) => (p_sheet_name ? lecturerRows(p_sheet_name, p_archive) : courseKeys().flatMap(c => lecturerRows(c.sheet_name, c.is_archive))),
        teaching_access() { const a = account(me()?.email); return a ? { email: a.email, name: a.name, display_name: shownName(a), photo: a.custom_photo || a.photo || '', role: a.role, assignments: a.assignments, professor_keys: [] } : null; },
        teaching_list_accounts() {
            const a = account(me()?.email);
            return (isAdmin(a) ? db.accounts : a?.role === 'lecturer' ? db.accounts.filter(x => x === a || x.role === 'student') : [a].filter(Boolean)).map(personRow);
        },
        teaching_set_account({ p_email, p_role, p_assignments, p_name }) {
            const mineToo = account(me()?.email), email = low(p_email), old = account(email);
            if (!isAdmin(mineToo) && p_role !== 'student') fail('Only administrators can do this', { code: '42501' });
            const given = list(p_assignments).map(x => ({ sheet_name: x.sheet_name, is_archive: !!x.is_archive }));
            if (old) Object.assign(old, { role: p_role, assignments: isAdmin(mineToo) || old === mineToo ? given : [...old.assignments.filter(x => !assigned(mineToo, x.sheet_name, x.is_archive)), ...given.filter(x => assigned(mineToo, x.sheet_name, x.is_archive))] });
            else { const known = db.students.find(s => s.email === email); db.accounts.push({ id: uuid(), email, name: p_name || known?.full_name || email.split('@')[0].split(/[._]/).map(w => w[0]?.toUpperCase() + w.slice(1)).join(' '), custom_name: '', custom_photo: '', photo: known ? face(known.full_name) : '', role: p_role, central_owner: false, website: '', assignments: given }); }
            return null;
        },
        teaching_set_profile({ p_email, p_custom_name, p_custom_photo }) { const a = account(p_email); if (a) Object.assign(a, { custom_name: text(p_custom_name), custom_photo: text(p_custom_photo) }); return null; },
        teaching_remove_account({ p_email }) {
            const a = account(p_email), by = account(me()?.email);
            if (isAdmin(by)) db.accounts = db.accounts.filter(x => x !== a); else if (a) a.assignments = a.assignments.filter(x => !assigned(by, x.sheet_name, x.is_archive));
            return null;
        },
        teaching_prepare_website: ({ p_email }) => ({ id: account(p_email)?.id }),
        teaching_save_programme({ p_id, p_code, p_name, p_archived }) {
            let p = db.programmes.find(x => x.id === p_id);
            if (!p) db.programmes.push(p = { id: Math.max(0, ...db.programmes.map(x => x.id)) + 1 });
            return Object.assign(p, { code: text(p_code), name: text(p_name), archived: !!p_archived });
        },
        teaching_set_programme_courses({ p_id, p_courses }) {
            courseKeys().forEach(c => {
                const row = db.rows.find(r => r.type === 'metadata' && r.b === 'programmes' && same(r, c.sheet_name, c.is_archive)), ids = String(row?.c || '').split(',').filter(x => x && Number(x) !== p_id);
                if (list(p_courses).some(x => same(x, c.sheet_name, c.is_archive))) ids.push(String(p_id));
                if (row) row.c = ids.join(',');
                else if (ids.length) db.rows.push({ ...c, type: 'metadata', b: 'programmes', c: ids.join(','), d: '', e: '', f: '', g: '', h: '', i: '', j: '', row_index: 90, row_uid: `p${db.next++}` });
            });
            return null;
        },
        teaching_delete_programme({ p_id }) { rpc.teaching_set_programme_courses({ p_id, p_courses: [] }); db.programmes = db.programmes.filter(p => p.id !== p_id); return null; },
        teaching_save_rows({ p_upserts = [], p_delete_uids = [] }) {
            const gone = db.rows.filter(r => list(p_delete_uids).includes(r.row_uid));
            if (gone.length) { access(gone[0].sheet_name, gone[0].is_archive); bin('content', gone[0].sheet_name, gone[0].is_archive, gone.map(r => ({ kind: r.type, label: rowLabel(r) })), { rows: inOrder(gone[0]).filter(r => gone.includes(r)), order: inOrder(gone[0]).map(r => r.row_uid) }); }
            db.rows = db.rows.filter(r => !gone.includes(r));
            list(p_upserts).forEach(r => { const old = db.rows.find(x => x.row_uid === r.row_uid); if (old) Object.assign(old, r); else db.rows.push({ ...r, is_archive: !!r.is_archive, row_uid: r.row_uid || uuid() }); });
            return p_upserts;
        },
        teaching_create_course({ p_rows, p_lecturers }) {
            adminOnly();
            const first = list(p_rows)[0] || fail('Invalid course');
            if (courseKeys().some(c => same(c, first.sheet_name, first.is_archive))) fail('A course with this name already exists');
            db.rows.push(...p_rows.map(r => ({ ...r, row_uid: r.row_uid || uuid() })));
            list(p_lecturers).forEach(email => account(email)?.assignments.push({ sheet_name: first.sheet_name, is_archive: !!first.is_archive }));
            return null;
        },
        teaching_move_course({ p_name, p_new_name, p_from_archive }) { access(p_name, p_from_archive, true); if (courseKeys().some(c => same(c, p_new_name, !p_from_archive))) fail('A course with this name already exists there'); carry(p_name, p_from_archive, p_new_name); return null; },
        teaching_delete_course({ p_name, p_archive }) {
            adminOnly();
            const part = all => all.filter(r => same(r, p_name, p_archive)), exams = part(db.exams), ids = new Set(exams.map(e => e.id));
            const data = { rows: part(db.rows), students: part(db.students), codes: part(db.codes), exams, submissions: db.submissions.filter(s => ids.has(s.exam_id)), attempts: db.attempts.filter(a => ids.has(a.exam_id)), accounts: db.accounts.filter(a => assigned(a, p_name, p_archive)).map(a => a.id) };
            const code = meta(p_name, p_archive, 'code'), title = meta(p_name, p_archive, 'title'), semester = meta(p_name, p_archive, 'semester'), year = meta(p_name, p_archive, 'year');
            bin('course', p_name, p_archive, [{ kind: 'course', label: p_name }], data, { code, title, semester, year, exams: exams.length, students: data.students.length + data.codes.length });
            for (const k of ['rows', 'students', 'codes', 'exams']) db[k] = db[k].filter(r => !data[k].includes(r));
            for (const k of ['submissions', 'attempts']) db[k] = db[k].filter(r => !data[k].includes(r));
            db.accounts.forEach(a => { a.assignments = a.assignments.filter(x => !same(x, p_name, p_archive)); });
            return null;
        },
        exam_move_course: () => null, exam_delete_course: () => null,

        // Recently deleted
        bin_ready: () => true,
        bin_list: ({ p_sheet, p_archive }) => db.bin.filter(b => b.kind !== 'course' && same(b, p_sheet, p_archive)).map(({ data, ...b }) => b),
        bin_restore({ p_ids }) {
            const b = db.bin.find(x => list(p_ids).includes(x.ids[0])) || fail('This was already restored'), d = copy(b.data);
            const lost = why => ({ restored: 0, kept: b.count, notes: [why] });
            if (['questions', 'submissions'].includes(b.kind) && !db.exams.some(e => e.id === d.exam_id)) return lost('Their exam was deleted: restore it first');
            if (b.kind === 'content') { // each after the item it followed, so a module keeps its own files
                const all = inOrder(b), band = r => Math.floor(r.row_index / 100000), counts = {};
                d.rows.forEach(r => { let i = d.order.indexOf(r.row_uid) - 1, at = -1; for (; i >= 0 && at < 0; i--) at = all.findIndex(x => x.row_uid === d.order[i]); if (at < 0 || band(all[at]) !== band(r)) { at = all.findIndex(x => band(x) >= band(r)) - 1; if (at === -2) at = all.length - 1; } all.splice(at + 1, 0, r); });
                all.forEach(r => { const n = band(r); counts[n] = (counts[n] || 0) + 1; r.row_index = n * 100000 + counts[n] * 10; });
                db.rows.push(...d.rows);
            }
            if (b.kind === 'exam') { db.exams.push(d.exam); db.submissions.push(...d.submissions); db.attempts.push(...d.attempts); }
            if (b.kind === 'questions') { const e = examOf(d.exam_id); rpc.exam_save_questions({ p_id: e.id, p_questions: backIn(e.questions, d) }); }
            if (b.kind === 'pool') db.pools[d.course] = backIn(db.pools[d.course] || [], d);
            if (b.kind === 'submissions') { if (submissionOf(examOf(d.exam_id), d.submission.exam_code ? `code:${d.submission.exam_code}` : d.submission.student_no)) return lost('This student has another submission now'); db.submissions.push(d.submission); }
            if (b.kind === 'students') db.students.push(...d.students.filter(s => !db.students.some(x => same(x, s.sheet_name, s.is_archive) && x.email === s.email)));
            if (b.kind === 'codes') db.codes.push(...d.codes.filter(c => !db.codes.some(x => same(x, c.sheet_name, c.is_archive) && x.code === c.code)));
            db.bin = db.bin.filter(x => x !== b);
            return { restored: b.count, kept: 0, notes: [] };
        },
        bin_courses: () => db.bin.filter(b => b.kind === 'course').map(b => ({ sheet_name: b.sheet_name, is_archive: b.is_archive, batch: b.ids[0], code: b.code, title: b.title, semester: b.semester, year: b.year, exams: b.exams, students: b.students, deleted_at: b.deleted_at, deleted_by: b.deleted_by, exists: courseKeys().some(c => same(c, b.sheet_name, b.is_archive)) })),
        bin_restore_course({ p_batch }) {
            const b = db.bin.find(x => x.ids[0] === p_batch) || fail('This was already restored'), d = copy(b.data);
            for (const k of ['rows', 'students', 'codes', 'exams', 'submissions', 'attempts']) db[k].push(...d[k]);
            db.accounts.filter(a => d.accounts.includes(a.id)).forEach(a => a.assignments.push({ sheet_name: b.sheet_name, is_archive: b.is_archive }));
            db.bin = db.bin.filter(x => x !== b);
            return { restored: d.rows.length, kept: 0 };
        },

        // Exams, for lecturers
        exam_schedule: ({ p_sheet, p_archive }) => db.exams.filter(e => same(e, p_sheet, p_archive) && e.visible).sort((a, b) => Date.parse(a.starts_at || '2999') - Date.parse(b.starts_at || '2999')).map(e => ({ label: e.label, type: e.type, starts_at: e.starts_at, duration_minutes: e.duration_minutes, hall: e.hall, weight: e.weight, sign_in: e.sign_in, has_questions: e.questions.length > 0, date_only: settingsOf(e.settings).date_only, ends_at: isoOr(lastEnd(e)), sittings: sittings(e).length ? sittings(e) : null, for_group: only(e) || null })),
        exam_course({ p_sheet, p_archive }) {
            const level = access(p_sheet, p_archive);
            finalizeCourse(p_sheet, p_archive);
            return { access: level, students: roll(p_sheet, p_archive).map(({ sheet_name, is_archive, list_order, ...s }) => s), codes: codesOf(p_sheet, p_archive).map(c => c.code), code_groups: Object.fromEntries(codesOf(p_sheet, p_archive).filter(c => c.group_name).map(c => [c.code, c.group_name])),
                exams: db.exams.filter(e => same(e, p_sheet, p_archive)).sort((a, b) => Date.parse(a.starts_at || '2999') - Date.parse(b.starts_at || '2999')).map(({ sheet_name, is_archive, password, moved, ...e }) => {
                    const x = examOf(e.id), subs = db.submissions.filter(s => s.exam_id === e.id && s.source !== 'manual'), kept = fileList(x);
                    return { ...e, settings: settingsOf(e.settings), has_password: !!password, password: level === 'manage' ? password || null : null, ends_at: isoOr(lastEnd(x)), is_open: isOpen(x), open_sitting: openSitting(x), submission_count: subs.length, graded_count: subs.filter(s => s.status === 'graded').length, file_count: kept.length, file_bytes: kept.reduce((n, u) => n + u.size, 0) };
                }) };
        },
        exam_check_students: ({ p_sheet, p_archive, p_students }) => list(p_students).map(x => {
            const no = text(x.student_no), email = low(x.email), others = db.students.filter(s => !same(s, p_sheet, p_archive)), clash = no && others.find(s => (s.student_no === no) !== (s.email === email) && s.student_no), name = others.find(s => s.email === email && low(s.full_name) !== low(x.full_name));
            return { student_no: no, email, ...(clash ? { conflict: `${clash.full_name}, ${clash.email}` } : {}), ...(!no && others.find(s => s.email === email) ? { student_no_elsewhere: others.find(s => s.email === email).student_no } : {}), ...(name ? { name_elsewhere: name.full_name } : {}) };
        }).filter(r => r.conflict || r.student_no_elsewhere || r.name_elsewhere),
        exam_save_students({ p_sheet, p_archive, p_students, p_remove }) {
            access(p_sheet, p_archive, true);
            const gone = db.students.filter(s => same(s, p_sheet, p_archive) && list(p_remove).includes(s.id));
            bin('students', p_sheet, p_archive, gone.map(s => ({ kind: 'student', label: s.full_name })), { students: gone });
            db.students = db.students.filter(s => !gone.includes(s));
            list(p_students).forEach((x, i) => {
                const no = text(x.student_no), email = low(x.email), name = text(x.full_name), edit = !!x.id;
                if (!name || !email) fail('Every student needs a name and an email');
                let s = edit ? db.students.find(r => r.id === x.id) : db.students.find(r => same(r, p_sheet, p_archive) && (r.email === email || (no && r.student_no === no)));
                if (edit && !s) fail('A student was removed meanwhile. Reload and try again.');
                if (!s) db.students.push(s = { id: uuid(), sheet_name: p_sheet, is_archive: !!p_archive, student_no: '', programme: '', exam_code: '', note: '', group_name: '' });
                Object.assign(s, { full_name: name, email, list_order: i });
                for (const k of ['student_no', 'programme', 'exam_code', 'note']) if (edit || text(x[k])) s[k] = text(x[k]);
                if (!s.student_no) s.student_no = db.students.find(r => r !== s && r.email === email)?.student_no || '';
                if ('group_name' in x) s.group_name = text(x.group_name).slice(0, 40);
            });
            const all = roll(p_sheet, p_archive);
            if (new Set(all.map(s => s.email)).size < all.length || new Set(all.filter(s => s.student_no).map(s => s.student_no)).size < all.filter(s => s.student_no).length) fail('Two students cannot share a student ID no. or an email');
            return null;
        },
        exam_save_codes({ p_sheet, p_archive, p_codes }) {
            access(p_sheet, p_archive, true);
            const wanted = [...new Set(list(p_codes).map(text).filter(Boolean))], old = codesOf(p_sheet, p_archive), gone = old.filter(c => !wanted.includes(c.code));
            if (wanted.some(c => !/^\S{1,32}$/.test(c))) fail('Exam codes must be single words of at most 32 characters');
            bin('codes', p_sheet, p_archive, gone.map(c => ({ kind: 'code', label: c.code })), { codes: gone });
            db.codes = db.codes.filter(c => !old.includes(c)).concat(wanted.map((code, i) => ({ sheet_name: p_sheet, is_archive: !!p_archive, code, list_order: i, group_name: old.find(c => c.code === code)?.group_name || '' })));
            return null;
        },
        exam_set_code_groups({ p_sheet, p_archive, p_groups }) { access(p_sheet, p_archive, true); codesOf(p_sheet, p_archive).forEach(c => { if (c.code in p_groups) c.group_name = text(p_groups[c.code]).slice(0, 40); }); return null; },
        exam_set_groups({ p_sheet, p_archive, p_groups }) { access(p_sheet, p_archive, true); roll(p_sheet, p_archive).forEach(s => { if (s.id in p_groups) s.group_name = text(p_groups[s.id]).slice(0, 40); }); return null; },
        exam_rename_group({ p_sheet, p_archive, p_from, p_to }) {
            access(p_sheet, p_archive, true);
            const to = text(p_to).slice(0, 40), all = [...roll(p_sheet, p_archive), ...codesOf(p_sheet, p_archive)];
            if (!to) fail('Type the group\'s new name');
            if (all.some(s => s.group_name !== p_from && low(s.group_name) === low(to))) fail(`There is already a group named ${to}: use that name, or another`);
            const them = all.filter(s => s.group_name === p_from); them.forEach(s => { s.group_name = to; });
            db.exams.filter(e => same(e, p_sheet, p_archive) && e.group_plan).forEach(e => { const p = e.group_plan; list(p.sittings).forEach(x => { if (x.group === p_from) x.group = to; }); for (const k of ['others', 'only']) if (p[k] === p_from) p[k] = to; Object.keys(p.moves || {}).forEach(k => { if (p.moves[k] === p_from) p.moves[k] = to; }); });
            return them.length;
        },
        exam_group_sources: ({ p_sheet, p_archive }) => courseKeys().filter(c => !same(c, p_sheet, p_archive) && roll(c.sheet_name, c.is_archive).some(s => s.group_name)).map(c => {
            const there = roll(c.sheet_name, c.is_archive), groups = {}; there.filter(s => s.group_name).forEach(s => { groups[s.group_name] = (groups[s.group_name] || 0) + 1; });
            const term = k => meta(c.sheet_name, c.is_archive, k);
            return { sheet_name: c.sheet_name, archived: c.is_archive, code: term('code'), title: term('title'), semester: term('semester'), year: term('year'), groups, matched: roll(p_sheet, p_archive).filter(s => there.some(o => o.email === s.email)).length, same_semester: term('semester') === meta(p_sheet, p_archive, 'semester') && term('year') === meta(p_sheet, p_archive, 'year'), code_groups: null, codes_matched: null };
        }),
        exam_copy_groups({ p_sheet, p_archive, p_from_sheet, p_from_archive }) { access(p_sheet, p_archive, true); const from = roll(p_from_sheet, p_from_archive), all = roll(p_sheet, p_archive); all.forEach(s => { s.group_name = from.find(o => o.email === s.email)?.group_name || ''; }); return all.filter(s => s.group_name).length; },
        exam_copy_code_groups({ p_sheet, p_archive, p_from_sheet, p_from_archive }) { access(p_sheet, p_archive, true); const from = codesOf(p_from_sheet, p_from_archive), all = codesOf(p_sheet, p_archive); all.forEach(c => { c.group_name = from.find(o => o.code === c.code)?.group_name || ''; }); return all.filter(c => c.group_name).length; },
        exam_set_move({ p_exam_id, p_student, p_group }) { const e = examOf(p_exam_id); access(e.sheet_name, e.is_archive, true); e.group_plan ||= {}; const moves = { ...(e.group_plan.moves || {}) }; delete moves[p_student]; if (text(p_group)) moves[p_student] = text(p_group); e.group_plan.moves = moves; return moves; },
        exam_time_clashes({ p_sheet, p_archive, p_exam_id, p_starts_at, p_duration, p_plan }) {
            if (!(p_duration > 0)) return [];
            const e = { sheet_name: p_sheet, is_archive: !!p_archive, starts_at: p_starts_at, duration_minutes: p_duration, group_plan: cleanPlan(p_plan) }, out = [];
            for (const s of roll(p_sheet, p_archive).filter(x => takes(e, x))) for (const o of db.exams.filter(x => x.id !== p_exam_id && x.visible && !x.is_archive && x.starts_at && x.duration_minutes && !settingsOf(x.settings).date_only)) {
                const there = db.students.find(x => same(x, o.sheet_name, o.is_archive) && x.email === s.email);
                if (!there || !takes(o, there)) continue;
                const g = sittingOf(e, s), h = sittingOf(o, there), a = startOf(e, g), b = endOf(e, g), c = startOf(o, h), d = endOf(o, h);
                if (!(c < b && a < d)) continue;
                const known = (() => { try { return !!access(o.sheet_name, o.is_archive); } catch { return false; } })();
                out.push({ student: s.id, name: s.full_name, group: g || null, starts_at: iso(a), other_exam: o.id, other_group: h || null, other_starts_at: iso(c), other_ends_at: iso(d), same_course: same(o, p_sheet, p_archive), course: known ? meta(o.sheet_name, o.is_archive, 'code') : null, exam: known ? o.label : null, type: known ? o.type : null });
            }
            return out;
        },
        exam_save_exam({ p_sheet, p_archive, p_exam: p, p_password }) {
            access(p_sheet, p_archive, true);
            let e = p.id ? examOf(p.id) : null;
            const signIn = p.sign_in || 'student_id';
            if (e && signIn !== e.sign_in && (db.submissions.some(s => s.exam_id === e.id && s.source !== 'manual') || db.attempts.some(a => a.exam_id === e.id))) fail('The sign-in cannot change: students have already taken this exam');
            if (e) finalize(e, 0);
            else db.exams.push(e = { id: uuid(), sheet_name: p_sheet, is_archive: !!p_archive, questions: [], settings: {}, group_plan: null, password: '', created_at: iso(now()) });
            const number = v => (v === '' || v == null ? null : Number(v));
            if (e.starts_at && p.starts_at && Date.parse(e.starts_at) !== Date.parse(p.starts_at)) e.moved = true;
            Object.assign(e, { label: text(p.label), type: p.type || e.type || 'quiz', starts_at: p.starts_at ? iso(Date.parse(p.starts_at)) : null, duration_minutes: number(p.duration_minutes), hall: text(p.hall), weight: number(p.weight), grading_key: p.grading_key || '', base: number(p.base) ?? 100, sign_in: signIn, shuffle_questions: p.shuffle_questions !== false, visible: !!p.visible, results_published: !!p.results_published, updated_at: iso(now()) });
            if (isObject(p.settings)) e.settings = settingsOf(p.settings);
            if (isObject(p.group_plan)) e.group_plan = cleanPlan(p.group_plan);
            if (Array.isArray(p.questions)) e.questions = withIds(p.questions);
            if (p_password != null) e.password = text(p_password) ? p_password : '';
            if (sittings(e).length) e.starts_at = iso(Math.min(...sittings(e).map(x => Date.parse(x.starts_at))));
            return e.id;
        },
        exam_save_questions({ p_id, p_questions }) {
            const e = examOf(p_id), before = e.questions, after = withIds(p_questions);
            access(e.sheet_name, e.is_archive, true);
            const gone = before.filter(q => !after.some(x => x.id === q.id));
            bin('questions', e.sheet_name, e.is_archive, gone.map(q => ({ kind: 'question', label: PLAIN(q) })), { exam_id: e.id, questions: gone, at: gone.map(q => before.indexOf(q)) }, { parent_label: e.label });
            e.questions = after; e.updated_at = iso(now());
            db.submissions.filter(s => s.exam_id === e.id && s.source !== 'manual').forEach(s => {
                const was = drawn(before, s.draws), is = drawn(after, s.draws);
                s.answers = moveAnswers(s.answers, idsOf(was), is);
                if (isObject(s.grades?.questionGrades)) { s.grades = moveGrades(s.grades, was, is); s.status = complete(s.grades, is) ? 'graded' : 'submitted'; }
            });
            return null;
        },
        async exam_add_image({ p_sheet, p_archive, p_mime, p_data }) {
            access(p_sheet, p_archive, true);
            const blob = blobOf(/^data:/.test(p_data) ? p_data : `data:${p_mime};base64,${p_data}`), i = uuid();
            if (!blob.size) fail('This image is empty');
            if (blob.size > 3 * 1048576) fail('Images can be at most 3 MB');
            await files.put(`image/${i}`, blob);
            db.images[i] = p_mime;
            return i;
        },
        exam_get_images: ({ p_exam_id }) => { const e = examOf(p_exam_id); return pictures([e.questions, db.submissions.filter(s => s.exam_id === e.id).map(s => s.draws)]); },
        exam_pool: ({ p_sheet }) => ({ course: courseBase(p_sheet), questions: poolOf(p_sheet), updated_at: null }),
        exam_pool_images: ({ p_sheet }) => pictures(poolOf(p_sheet)),
        exam_save_pool({ p_sheet, p_archive, p_questions }) {
            access(p_sheet, p_archive, true);
            const course = courseBase(p_sheet), next = withIds(p_questions), gone = poolOf(p_sheet).filter(q => !next.some(x => x.id === q.id));
            bin('pool', p_sheet, p_archive, gone.map(q => ({ kind: 'question', label: PLAIN(q) })), { course, questions: gone, at: gone.map(q => poolOf(p_sheet).indexOf(q)) });
            return (db.pools[course] = next);
        },
        exam_link_pool({ p_sheet, p_archive, p_ids, p_apart }) { access(p_sheet, p_archive, true); poolOf(p_sheet).forEach(q => { if (list(p_ids).includes(q.id)) { if (text(p_apart)) q.apart = text(p_apart); else delete q.apart; } }); return poolOf(p_sheet); },
        exam_grading_links: ({ p_sheet, p_archive }) => db.exams.filter(e => same(e, p_sheet, p_archive) && e.grading_key).map(e => ({ grading_key: e.grading_key, label: e.label, type: e.type, results_published: e.results_published })),
        exam_rename_grading_keys({ p_sheet, p_archive, p_map }) { db.exams.filter(e => same(e, p_sheet, p_archive) && p_map[e.grading_key]).forEach(e => { e.grading_key = p_map[e.grading_key]; }); return null; },
        exam_set_exam_flags({ p_id, p_visible, p_results_published }) { const e = examOf(p_id); access(e.sheet_name, e.is_archive, true); if (p_visible != null) e.visible = p_visible; if (p_results_published != null) e.results_published = p_results_published; return null; },
        exam_delete_exam({ p_id }) {
            const e = examOf(p_id); access(e.sheet_name, e.is_archive, true);
            const submissions = db.submissions.filter(s => s.exam_id === p_id), attempts = db.attempts.filter(a => a.exam_id === p_id);
            bin('exam', e.sheet_name, e.is_archive, [{ kind: 'exam', label: e.label }], { exam: e, submissions, attempts }, { with: submissions.length });
            db.exams = db.exams.filter(x => x !== e); db.submissions = db.submissions.filter(s => !submissions.includes(s)); db.attempts = db.attempts.filter(a => !attempts.includes(a));
            return null;
        },
        exam_submissions({ p_exam_id }) {
            const e = examOf(p_exam_id); access(e.sheet_name, e.is_archive); finalize(e);
            return db.submissions.filter(s => s.exam_id === e.id).sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at)).map(({ exam_id, student_id, draws, ...s }) => ({ ...s, review: db.reviews.find(r => r.exam_id === e.id && r.who === (s.exam_code ? `code:${s.exam_code}` : s.student_no))?.review || null, questions: hasPool(e.questions) ? drawn(e.questions, draws) : null,
                files: fileList(e, s).map(u => ({ id: u.id, question: u.question, name: u.name, size: u.size, path: u.path, uploaded_at: u.at })) }));
        },
        exam_upload_paths: ({ p_exam_id }) => fileList(examOf(p_exam_id)).map(u => u.path),
        exam_save_grades({ p_submission_id, p_grades, p_status }) { const s = submissionById(p_submission_id), e = examOf(s.exam_id); access(e.sheet_name, e.is_archive); Object.assign(s, { grades: p_grades, status: p_status, graded_at: iso(now()) }); return null; },
        exam_update_answer_keys({ p_exam_id, p_changes }) {
            const e = examOf(p_exam_id); access(e.sheet_name, e.is_archive, true);
            const FIELDS = ['correct_answers', 'accepted_answers', 'answer', 'tolerance', 'explanation']; let n = 0;
            list(p_changes).forEach(c => {
                const s = submissionById(c.submission);
                if (c.keys && s.draws) for (const [item, keys] of Object.entries(c.keys)) s.draws[item] = list(s.draws[item]).map(q => { if (!keys[q.id]) return q; const next = { ...q }; FIELDS.forEach(f => { delete next[f]; if (keys[q.id][f] != null) next[f] = keys[q.id][f]; }); return next; });
                if (c.grades) Object.assign(s, { grades: c.grades, status: c.status, graded_at: iso(now()) });
                n++;
            });
            return n;
        },
        exam_delete_submission({ p_id }) { const s = submissionById(p_id), e = examOf(s.exam_id); access(e.sheet_name, e.is_archive, true); bin('submissions', e.sheet_name, e.is_archive, [{ kind: 'submission', label: s.student_name || s.exam_code }], { exam_id: e.id, submission: s }, { parent_label: e.label }); dropSubmission(s); return null; },
        exam_attempts({ p_exam_id }) {
            const e = examOf(p_exam_id); access(e.sheet_name, e.is_archive);
            return db.attempts.filter(a => a.exam_id === e.id).map(a => { const seen = a.sample && isOpen(e) ? now() - 12000 : Date.parse(a.last_seen); return { who: a.who, last_seen: iso(seen), live: seen > now() - 120000, sitting: sittings(e).length ? whoSitting(e, a.who) : null, draft_at: a.draft_at, returned: a.returned.length, returned_at: a.returned_at,
                integrity: a.draft?.integrity && !submissionOf(e, a.who) ? (({ times, ...i }) => i)(a.draft.integrity) : null, review: db.reviews.find(r => r.exam_id === e.id && r.who === a.who)?.review || null, move_allowed_until: a.device !== 'returned' && a.move_allowed_at && Date.parse(a.move_allowed_at) > now() - 18e5 ? iso(Date.parse(a.move_allowed_at) + 18e5) : null }; });
        },
        exam_set_review({ p_exam_id, p_who, p_review }) { db.reviews = db.reviews.filter(r => !(r.exam_id === p_exam_id && r.who === p_who)); if (list(p_review?.dismissed).length) db.reviews.push({ exam_id: p_exam_id, who: p_who, review: { dismissed: p_review.dismissed } }); return null; },
        exam_allow_move({ p_exam_id, p_who }) { const a = attemptOf(examOf(p_exam_id), p_who) || fail('They have not started this exam: they can start it on any computer'); a.move_allowed_at = iso(now()); return iso(now() + 18e5); },
        exam_return_submission: ({ p_id }) => handBack(p_id, false),
        exam_return_new_paper: ({ p_id }) => handBack(p_id, true),
        exam_add_submission({ p_exam_id, p_student, p_code, p_submission: p }) {
            const e = examOf(p_exam_id), code = text(p_code) || null, imported = isObject(p?.answers);
            access(e.sheet_name, e.is_archive, imported);
            if (e.questions.length && e.starts_at && now() >= Date.parse(e.starts_at) && now() <= lastEnd(e) + 6e5) fail('The exam is still taking answers: grade it once it has closed');
            const s = e.sign_in === 'anonymous' ? null : db.students.find(x => x.id === p_student) || fail('This student is not on the course\'s class list'), who = s ? studentKey(s) : `code:${code}`;
            if (!s && !codesOf(e.sheet_name, e.is_archive).some(c => c.code === code)) fail('This exam code is not on the course\'s list');
            if (submissionOf(e, who)) fail(s ? 'This student already has a submission' : 'This exam code already has a submission');
            const draws = imported && hasPool(e.questions) ? attemptOf(e, who)?.draws || Object.fromEntries(e.questions.filter(q => q.type === 'pool').map(q => [q.id, list(p.question_ids).map(i => poolOf(e.sheet_name).find(c => `${q.id}-${c.id}` === i)).filter(Boolean)])) : null, i = uuid();
            db.submissions.push({ id: i, exam_id: e.id, student_id: s?.id || null, student_no: s ? who : '', student_name: s?.full_name || '', student_email: s?.email || '', exam_code: s ? null : code, submitted_at: iso(now()), answers: imported ? moveAnswers(p.answers, p.question_ids, drawn(e.questions, draws)) : {}, fingerprint: p?.fingerprint || {}, activity: p?.activity || {}, network: [], auto_submitted: false, late: false, status: 'submitted', grades: null, graded_at: null, source: imported ? 'imported' : 'manual', delivery: { added_by: me()?.email, file_time: p?.file_time }, draws });
            return i;
        },
        exam_gradebook({ p_sheet, p_archive }) { access(p_sheet, p_archive); finalizeCourse(p_sheet, p_archive); return db.exams.filter(e => same(e, p_sheet, p_archive)).flatMap(e => db.submissions.filter(s => s.exam_id === e.id).map(s => ({ exam_id: e.id, student_no: s.student_no, student_id: s.student_id, exam_code: s.exam_code, status: s.status, source: s.source, late: s.late, total: s.grades?.totalScore ?? null, max: s.grades?.maxScore ?? null }))); },
        exam_student_record({ p_student }) {
            const me1 = db.students.find(s => s.id === p_student) || fail('This student is no longer on the list');
            return db.students.filter(s => s.id === me1.id || s.email === me1.email).filter(s => { try { return access(s.sheet_name, s.is_archive); } catch { return false; } }).sort((a, b) => (b.id === me1.id) - (a.id === me1.id)).map(o => ({ sheet_name: o.sheet_name, archived: o.is_archive, current: o.id === me1.id, ...Object.fromEntries(['code', 'title', 'semester', 'year'].map(k => [k, meta(o.sheet_name, o.is_archive, k)])), student: { id: o.id, student_no: o.student_no, full_name: o.full_name, email: o.email, programme: o.programme, note: o.note },
                exams: db.exams.filter(e => same(e, o.sheet_name, o.is_archive) && e.sign_in !== 'anonymous').map(e => { const x = submissionOf(e, studentKey(o)); return { id: e.id, label: e.label, type: e.type, starts_at: e.starts_at, weight: e.weight, base: e.base, results_published: e.results_published, question_count: e.questions.length, submission: x ? { status: x.status, source: x.source, late: x.late, submitted_at: x.submitted_at, total: x.grades?.totalScore ?? null, max: x.grades?.maxScore ?? null } : null }; }) }));
        },

        // Exams, for students
        exam_student_sign_in({ p_student_no, p_password, p_device }) {
            const near = [];
            db.students.filter(s => !s.is_archive && s.student_no && s.student_no === text(p_student_no)).forEach(s => db.exams.filter(e => same(e, s.sheet_name, false) && e.sign_in === 'student_id' && e.visible && e.password && e.password === p_password && takes(e, s)).forEach(e => near.push({ s, e, at: startOf(e, sittingOf(e, s)) })));
            const hit = near.sort((a, b) => Math.abs(a.at - now()) - Math.abs(b.at - now()))[0];
            if (!hit) fail('Wrong student ID no. or password', { code: '28P01' });
            const { s, e } = hit, end = endOf(e, sittingOf(e, s)), start = startOf(e, sittingOf(e, s));
            if (!Number.isFinite(end)) fail('This exam has no date and time yet: ask your lecturer', { hint: 'not_scheduled' });
            if (now() > end) fail('This exam is over, so its password no longer signs in', { hint: sittings(e).length ? `group_over:${sittingOf(e, s)}` : 'exam_over' });
            if (now() < start - 36e5) fail('This exam has not opened yet: you can sign in from an hour before it starts', { hint: `opens_at:${iso(start)}` });
            if (handedIn(e, studentKey(s))) fail('You have already submitted this exam, so its password no longer signs you in', { hint: 'submitted' });
            const token = `t${uuid()}`, until = iso(end + 9e5);
            for (const k of Object.keys(db.sessions)) if (db.sessions[k].student_id === s.id) delete db.sessions[k];
            db.sessions[token] = { kind: 'student', student_id: s.id, exam_id: e.id, device: p_device, expires_at: until };
            return { token, expires_at: until, name: s.full_name, student_no: s.student_no, exam_id: e.id, server_now: iso(now()) };
        },
        exam_anonymous_start({ p_code, p_password, p_device }) {
            const code = text(p_code), e = db.exams.find(x => x.sign_in === 'anonymous' && !x.is_archive && isOpen(x) && x.password && x.password === p_password && codesOf(x.sheet_name, false).some(c => c.code === code));
            if (!e) fail('Wrong exam code or password, or the exam is not open now', { code: '28P01' });
            const who = `code:${code}`;
            if (handedIn(e, who)) fail('This exam code has already submitted the exam');
            const a = claim(e, who, p_device), token = `t${uuid()}`;
            db.sessions[token] = { kind: 'anonymous', code, exam_id: e.id, device: p_device, expires_at: iso(endOf(e, whoSitting(e, who)) + 9e5) };
            return given(e, who, { token, expires_at: db.sessions[token].expires_at, exam_code: code, draft: a.draft, draft_at: a.draft_at, returned: !!a.returned_at, seed: a.paper ? `${who}:paper${a.paper}` : null, paper: a.paper });
        },
        exam_sign_out({ p_token }) { delete db.sessions[p_token]; return null; },
        exam_dashboard({ p_token } = {}) {
            const rows = mine(p_token), s = sessionOf(p_token);
            rows.forEach(r => finalizeCourse(r.sheet_name, r.is_archive));
            return { email: rows[0]?.email || me()?.email || null, signed_in_by: s ? 'student_id' : me() ? 'google' : null, signed_in_exam: s?.exam_id || null, server_now: iso(now()), courses: rows.map(r => ({ sheet_name: r.sheet_name, archived: r.is_archive, ...Object.fromEntries(['code', 'title', 'semester', 'year'].map(k => [k, meta(r.sheet_name, r.is_archive, k)])), colours: meta(r.sheet_name, r.is_archive, 'theme_colours'), student: { name: r.full_name, student_no: r.student_no, group: r.group_name || null },
                exams: db.exams.filter(e => same(e, r.sheet_name, r.is_archive) && e.visible && (takes(e, r) || submissionOf(e, studentKey(r)))).sort((a, b) => Date.parse(a.starts_at || '2999') - Date.parse(b.starts_at || '2999')).map(e => {
                    const who = studentKey(r), sub = submissionOf(e, who), a = attemptOf(e, who);
                    return { ...summaryFor(e, sittingOf(e, r)), submitted_at: sub && sub.source !== 'manual' ? sub.submitted_at : null, status: sub?.status || null, late: !!sub?.late, source: sub?.source || null, score: e.results_published ? sub?.grades?.totalScore ?? null : null, max_score: e.results_published ? sub?.grades?.maxScore ?? null : null, returned: !sub && !!a?.returned_at, new_paper: !sub && !!a?.returned_at && a.paper > 0 && !a.draft, started: !sub && !!a, password_entered: s?.exam_id === e.id };
                }) })) };
        },
        exam_start({ p_exam_id, p_token, p_password, p_device }) {
            const e = examOf(p_exam_id);
            if (!e.visible) fail('This exam is not available');
            if (e.sign_in === 'anonymous') fail('Sign in with your exam code for this exam');
            if (e.is_archive) fail('This course is archived: its exams are closed');
            const s = examStudent(e, p_token), who = studentKey(s), group = sittingOf(e, s);
            if (!takes(e, s) && !attemptOf(e, who)) fail(`This exam is only for ${groupLabel(only(e))}, and you are not in it. If that is wrong, ask your lecturer.`);
            if (!isOpenFor(e, group)) { if (sittings(e).length && isOpen(e)) fail(`Another group is taking this exam now: yours (${group}) takes it at its own time`, { hint: `group_time:${group}|${iso(startOf(e, group))}` }); fail('This exam is not open now'); }
            if (e.password && sessionOf(p_token)?.exam_id !== e.id && e.password !== p_password) fail('The exam password is incorrect', { code: '28P01' });
            if (handedIn(e, who)) fail('You have already submitted this exam');
            const a = claim(e, who, p_device);
            return given(e, who, { student: { name: s.full_name, email: s.email, student_no: s.student_no }, draft: a.draft, draft_at: a.draft_at, returned: !!a.returned_at, seed: a.paper ? `${who}:paper${a.paper}` : null, paper: a.paper });
        },
        exam_current({ p_exam_id, p_token, p_device }) {
            const e = examOf(p_exam_id), who = whoTaking(e, p_token), group = whoSitting(e, who);
            if (!attemptOf(e, who)) fail('Start the exam from your dashboard');
            if (handedIn(e, who)) fail('You have already submitted this exam');
            if (!(now() >= startOf(e, group) && now() <= endOf(e, group) + 6e5)) fail('This exam is not taking answers now');
            claim(e, who, p_device);
            return given(e, who);
        },
        exam_heartbeat({ p_token, p_device, p_exam_id, p_draft }) {
            const s = sessionOf(p_token), out = { signed_in: s?.kind === 'student', server_now: iso(now()) };
            if (s?.kind === 'student') out.session_until = s.expires_at;
            const e = p_exam_id && db.exams.find(x => x.id === p_exam_id);
            if (!p_exam_id) return out;
            if (!e) return { ...out, exam: 'closed' };
            let who = null; try { who = whoTaking(e, p_token); } catch { }
            if (!who) return { ...out, exam: 'signed_out' };
            if (handedIn(e, who)) return { ...out, exam: 'submitted' };
            const end = endOf(e, whoSitting(e, who));
            if (!(now() <= end + 6e5)) return { ...out, exam: 'closed' };
            const a = claim(e, who, p_device);
            if (isObject(p_draft)) Object.assign(a, { draft: p_draft, draft_at: iso(now()) });
            return { ...out, exam: 'ok', ends_at: iso(end), version: version(paper(e, who)), paper: a.paper };
        },
        exam_submit({ p_exam_id, p_token, p_submission: p }) {
            const e = examOf(p_exam_id); let s;
            try { s = examStudent(e, p_token); } catch (error) { const a = p.submit_key && db.attempts.find(x => x.exam_id === e.id && x.key === p.submit_key); s = a && whoStudent(e, a.who); if (!s) throw error; }
            return receive(e, studentKey(s), p, s);
        },
        exam_anonymous_submit({ p_token, p_submission: p }) { const s = sessionOf(p_token), a = !s && db.attempts.find(x => x.key && x.key === p.submit_key); if (!s && !a) fail('Your exam session has expired. Keep your backup file and contact your lecturer.'); return receive(examOf(s?.exam_id || a.exam_id), s ? `code:${s.code}` : a.who, p, null); },
        exam_images({ p_exam_id, p_token }) { const e = examOf(p_exam_id); return pictures(paper(e, whoTaking(e, p_token))); },
        exam_upload_start({ p_exam_id, p_token, p_question, p_name, p_size, p_device }) {
            const e = examOf(p_exam_id), who = whoTaking(e, p_token);
            claim(e, who, p_device);
            const q = paper(e, who)[p_question - 1], name = text(p_name), ext = (/\.[^.]+$/.exec(name)?.[0] || '').toLowerCase();
            if (q?.type !== 'attachment') fail('This question takes no file');
            if (list(q.allowed_types).length && !q.allowed_types.some(t => low(t) === ext)) fail(`This question takes only ${q.allowed_types.join(', ')} files`);
            const u = { id: uuid(), exam_id: e.id, who, question: p_question, name, size: p_size, at: null };
            u.path = `exam/${u.id}/${name.replace(/[^A-Za-z0-9._-]+/g, '_')}`;
            (db.examFiles ||= []).push(u);
            return { id: u.id, bucket: 'exam-uploads', path: u.path };
        },
        exam_my_result({ p_exam_id, p_token }) {
            const e = examOf(p_exam_id), s = mine(p_token).find(x => same(x, e.sheet_name, e.is_archive)) || fail('You are not on this course\'s class list', { code: '42501' }), sub = submissionOf(e, studentKey(s));
            if (!e.results_published) fail('Results are not published yet');
            return { ...summary(e), submission: sub ? { submitted_at: sub.submitted_at, grades: sub.grades ? { totalScore: sub.grades.totalScore, maxScore: sub.grades.maxScore, feedback: sub.grades.feedback } : null, status: sub.status, source: sub.source } : null };
        },

        // Files students hand in
        uploads_ready: () => true,
        upload_box({ p_box }) {
            const r = boxRow(p_box) || fail('This upload box no longer exists', { hint: 'gone' }), rules = rulesOf(r), who = hander(r), s = who.s, all = s ? db.uploads.filter(f => f.box === p_box && f.person === s.id && f.at) : [];
            return { id: p_box, title: r.c, course_code: meta(r.sheet_name, r.is_archive, 'code') || r.sheet_name, course_title: meta(r.sheet_name, r.is_archive, 'title') || '', now: iso(now()), state: r.is_archive ? 'closed' : boxState(rules), rules, email: who.email || null, listed: who.listed, name: s?.full_name || null, student_no: s?.student_no || null, staff: who.staff,
                names: s && rules.name_mode !== 'keep' ? Array.from({ length: rules.files }, (_, i) => formatName(rules.name, { s, box: r, slot: i + 1, own: '' })) : null, prune: rules.keep ? all.filter(f => f.path && f.newer >= rules.keep).map(f => f.path) : [],
                files: all.sort((a, b) => a.slot - b.slot || b.version - a.version).map(f => ({ id: f.id, slot: f.slot, version: f.version, latest: !f.newer, name: f.name, original: f.original, size: f.size, at: f.at, late: f.late, path: f.path })) };
        },
        upload_start({ p_box, p_slot, p_name, p_size, p_info, p_as }) {
            const r = boxRow(p_box) || fail('This upload box no longer exists', { hint: 'gone' }), rules = rulesOf(r), who = hander(r), s = who.s, state = boxState(rules);
            if (!s) fail(who.email ? 'You are not on this course\'s class list' : 'You were signed out', { hint: 'sign_in' });
            if (!who.staff && !['open', 'late'].includes(state)) fail(state === 'early' ? 'This box is not open yet' : 'The deadline has passed', { hint: state });
            const ext = (/\.[a-z0-9]{1,10}$/i.exec(p_name)?.[0] || '').toLowerCase(), base = p_name.slice(0, p_name.length - ext.length), old = db.uploads.filter(f => f.box === p_box && f.person === s.id && f.slot === p_slot && f.at);
            if (list(rules.types).length && !rules.types.includes(ext)) fail(`Only ${rules.types.join(', ')} files are accepted`, { hint: 'type' });
            if (p_size > rules.max_mb * 1048576) fail(`The limit is ${rules.max_mb} MB`, { hint: 'size' });
            if (old.length && (!rules.again || (rules.times != null && old.length > rules.times))) fail('This file can\'t be replaced any more', { hint: 'again' });
            let name = p_name;
            if (rules.name_mode !== 'keep' && rules.name) {
                name = formatName(rules.name, { s, box: r, slot: p_slot, own: base }) + ext;
                if (rules.name_mode === 'match' && name !== p_name && p_as !== name) fail('The name must follow the format', { hint: 'name', details: name });
            }
            const info = p_info || {}, f = { id: uuid(), box: p_box, sheet_name: r.sheet_name, is_archive: !!r.is_archive, person: s.id, student_no: s.student_no, student_name: s.full_name, email: s.email, slot: p_slot, version: Math.max(0, ...old.map(x => x.version)) + 1, newer: 0, name, original: p_name, size: p_size, mime: '', at: null, started: iso(now()), late: state === 'late', etag: '', device: info.device?.id || 'this-browser', agent: navigator.userAgent, facts: { author: info.file?.author, last_by: info.file?.last_by, modified: info.file?.modified, platform: info.device?.platform }, info, test: !!who.staff, deleted_at: null, deleted_by: '' };
            f.path = `box/${f.id}/${name.normalize('NFD').replace(/[^A-Za-z0-9._-]+/g, '_')}`;
            db.uploads.push(f);
            return { id: f.id, bucket: 'assignment-uploads', path: f.path, name };
        },
        upload_counts({ p_sheet, p_archive }) {
            access(p_sheet, p_archive);
            const count = all => ({ files: all.filter(stored).length, bytes: all.filter(stored).reduce((n, f) => n + f.size, 0), students: new Set(all.filter(f => f.at && !f.test).map(f => f.person)).size }), boxes = {}, left = {}, group = {};
            db.uploads.filter(f => same(f, p_sheet, p_archive)).forEach(f => (group[f.box] ||= []).push(f));
            db.rows.filter(r => r.i === 'upload' && same(r, p_sheet, p_archive)).forEach(r => { boxes[r.h] = count(group[r.h] || []); });
            Object.entries(group).forEach(([b, all]) => { if (!boxes[b] && all.some(stored)) left[b] = count(all); });
            const all = roll(p_sheet, p_archive);
            return { listed: all.length, able: all.filter(s => s.email).length, boxes, left };
        },
        upload_list({ p_box }) {
            const r = boxRow(p_box), all = db.uploads.filter(f => f.box === p_box), at = r || all[0] || fail('This upload box no longer exists');
            const level = access(at.sheet_name, at.is_archive);
            return { access: level, now: iso(now()), box: r ? { id: p_box, title: r.c, parent: parentOf(r), rules: rulesOf(r) } : null, students: roll(at.sheet_name, at.is_archive).map(s => ({ id: s.id, student_no: s.student_no, name: s.full_name, email: s.email, group: s.group_name || '' })),
                files: all.map(({ info, sheet_name, is_archive, ...f }) => f), storage: { box: all.filter(stored).reduce((n, f) => n + f.size, 0), all: db.uploads.filter(stored).reduce((n, f) => n + f.size, 0) } };
        },
        upload_info({ p_id }) { const f = db.uploads.find(u => u.id === p_id) || fail('This file no longer exists'); return { info: f.info || { file: { ...f.facts, program: 'Microsoft Word', pages: 4, words: 812 }, device: { platform: 'Windows 11', timezone: 'Europe/Tirane', lang: 'en-GB' } }, ip: '10.0.4.31', student_email: f.email, device: f.device, user_agent: f.agent }; },
        upload_paths: p => { access(p.p_sheet, p.p_archive, true); return db.uploads.filter(f => inBoxes(p, f) && f.path).map(f => f.path); },
        upload_forget: p => { access(p.p_sheet, p.p_archive, true); const left = db.uploads.filter(f => inBoxes(p, f) && stored(f)).length; if (!left) db.uploads = db.uploads.filter(f => !inBoxes(p, f)); return left; },
        upload_reset({ p_ids }) { db.uploads = db.uploads.filter(f => !list(p_ids).includes(f.id)); return null; }
    };
    function handBack(i, fresh) {
        const s = submissionById(i), e = examOf(s.exam_id), who = s.exam_code ? `code:${s.exam_code}` : s.student_no;
        access(e.sheet_name, e.is_archive, true);
        if (s.source === 'manual') fail('There is nothing to hand back: no answers were submitted');
        let a = attemptOf(e, who);
        if (!a) db.attempts.push(a = { exam_id: e.id, who, draft: null, draws: null, paper: 0, returned: [], network: s.network || [] });
        a.returned.push({ submitted_at: s.submitted_at, returned_at: iso(now()), returned_by: me()?.email });
        Object.assign(a, { device: 'returned', move_allowed_at: null, last_seen: iso(now() - 36e5), returned_at: iso(now()), sample: false });
        if (fresh) Object.assign(a, { draft: null, draft_at: null, draws: null, paper: a.paper + 1 });
        else {
            const ids = idsOf(drawn(e.questions, s.draws)), answers = {}, confirmations = {};
            ids.forEach((_, k) => { const v = s.answers[`ans-${k + 1}`]; if (v != null && !['[NOT CONFIRMED]', '[TEXT_ONLY_NO_ANSWER_REQUIRED]'].includes(v)) { answers[`ans-${k + 1}`] = v; confirmations[`q-${k + 1}`] = true; const m = s.answers[`ans-${k + 1}_metadata`]; if (m) answers[`ans-${k + 1}_metadata`] = m; } });
            Object.assign(a, { draws: s.draws || a.draws, draft_at: iso(now()), draft: { answers, confirmations, question_ids: ids, integrity: { count: s.activity?.count || 0, total: s.activity?.total_seconds || 0, leaves: s.activity?.leaves || [], away: null, cooldownLeft: 0, cooldownTotal: s.activity?.cooldown_seconds_total || 0 } } });
        }
        dropSubmission(s);
        return null;
    }

    // --- Asking it: the visitor's own changes are saved after each step ---
    const READS = /^(teaching_(directory|programmes|resolve|site|central|lecturers|access|list)|bin_(ready|list|courses)|uploads_ready|upload_(box|counts|list|info|paths)|exam_(schedule|pool$|pool_images|get_images|images|grading_links|group_sources|time_clashes|check|my_result|upload_paths|student_record))/;
    const pause = ms => new Promise(done => setTimeout(done, ms));
    async function answer(work, saves) {
        await pause(60);
        try {
            load();
            const data = await work();
            if (saves) save();
            return { data: data === undefined ? null : copy(data), error: null };
        } catch (error) {
            if (!error.code) console.error('Demo:', error);
            return { data: null, error: { message: error.message, code: error.code || '', hint: error.hint || null, details: error.details || null } };
        }
    }
    const ask = (name, args) => answer(() => { if (!rpc[name]) { console.warn('Demo: no step called', name); fail('Could not find the function', { code: 'PGRST202' }); } return rpc[name](copy(args || {})); }, !READS.test(name));

    // Tables: the courses' rows, the timetable's, and who may edit the timetable.
    class Query {
        constructor(table) { this.table = table; this.tests = []; this.sorts = []; this.act = 'select'; this.span = [0, Infinity]; }
        select() { return this; }
        eq(k, v) { this.tests.push(r => String(r[k]) === String(v)); return this; }
        neq(k, v) { this.tests.push(r => String(r[k]) !== String(v)); return this; }
        in(k, values) { const set = new Set(values.map(String)); this.tests.push(r => set.has(String(r[k]))); return this; }
        order(k, { ascending = true } = {}) { this.sorts.push([k, ascending]); return this; }
        limit(n) { this.span = [0, n]; return this; }
        range(a, b) { this.span = [a, b + 1]; return this; }
        upsert(rows) { this.act = 'upsert'; this.rows = [].concat(rows); return this; }
        delete() { this.act = 'delete'; return this; }
        single() { this.one = true; return this; }
        maybeSingle() { this.maybe = true; return this; }
        run() {
            if (this.table === 'admins') { const a = account(me()?.email); if (isAdmin(a)) return { name: shownName(a).split(' ')[0], surname: shownName(a).split(' ').slice(1).join(' '), email: a.email }; fail('No rows', { code: 'PGRST116' }); }
            const name = { course_rows: 'rows', timetable_rows: 'timetable' }[this.table], hit = db[name].filter(r => this.tests.every(t => t(r)));
            if (this.act !== 'select' && name === 'timetable') adminOnly();
            if (this.act === 'upsert') { this.rows.forEach(r => { const old = db[name].find(x => x.row_uid === r.row_uid); if (old) Object.assign(old, r); else db[name].push(copy(r)); }); return this.rows; }
            if (this.act === 'delete') { db[name] = db[name].filter(r => !hit.includes(r)); return hit; }
            const out = [...hit].sort((a, b) => { for (const [k, up] of this.sorts) if (a[k] !== b[k]) return (a[k] > b[k] ? 1 : -1) * (up ? 1 : -1); return 0; }).slice(...this.span);
            return this.one || this.maybe ? out[0] || (this.maybe ? null : fail('No rows', { code: 'PGRST116' })) : out;
        }
        then(ok, no) { return answer(() => this.run(), this.act !== 'select').then(ok, no); }
    }

    // --- The library the pages expect, and plain requests to the database's address ---
    const storage = { from: () => ({
        remove: paths => answer(async () => { for (const p of paths) { await files.drop(p); forgetFile(p); } return paths; }, true),
        createSignedUrl: async path => { load(); const blob = await files.get(path); return blob ? { data: { signedUrl: URL.createObjectURL(blob) }, error: null } : { data: null, error: { message: 'The file is gone' } }; },
        download: async path => { load(); const blob = await files.get(path); return blob ? { data: blob, error: null } : { data: null, error: { message: 'The file is gone' } }; },
        upload: async (path, blob) => { await files.put(path, blob); return { data: { path }, error: null }; }
    }) };
    const choose = back => { window.dispatchEvent(new CustomEvent('demo:choose', { detail: back })); return new Promise(() => { }); };
    const library = {
        createClient: () => ({
            rpc: ask, from: table => new Query(table), storage,
            auth: {
                getSession: async () => ({ data: { session: session() }, error: null }), getUser: async () => ({ data: { user: session()?.user || null }, error: null }),
                refreshSession: async () => ({ data: { session: session() }, error: session() ? null : { message: 'Signed out' } }),
                onAuthStateChange: fn => { listeners.push(fn); Promise.resolve().then(() => fn('INITIAL_SESSION', session())); return { data: { subscription: { unsubscribe() { listeners.splice(listeners.indexOf(fn), 1); } } } }; },
                signInWithOAuth: ({ options } = {}) => choose(options?.redirectTo), signInWithIdToken: () => choose(),
                signOut: async () => { local.api.removeItem(KEY); listeners.forEach(fn => fn('SIGNED_OUT', null)); window.dispatchEvent(new CustomEvent('demo:person')); return { error: null }; }
            },
            functions: { invoke: async () => ({ data: null, error: null }) }
        })
    };
    Object.defineProperty(window, 'supabase', { get: () => library, set() { }, configurable: true });

    const HOST = 'https://sreqxyznaymvksygradu.supabase.co/';
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', date: new Date().toUTCString() } });
    // A plain request the demo answers itself, or null for one it does not know.
    async function request(url, init = {}) {
        if (/^https:\/\/ipwho\.is\//.test(url)) return json({ success: true, connection: { org: 'Campus network' }, city: 'Tirana', country: 'Albania' });
        if (!url.startsWith(HOST)) return null;
        const at = new URL(url), step = /\/rpc\/([a-z_]+)/.exec(at.pathname)?.[1], table = /\/rest\/v1\/([a-z_]+)$/.exec(at.pathname)?.[1];
        if (at.pathname.endsWith('/eis-timetable')) { await pause(250); return new Response(week(at.searchParams.get('cId')), { headers: { 'content-type': 'text/html' } }); }
        const { data, error } = step ? await ask(step, init.body ? JSON.parse(init.body) : {}) : table ? await new Query(table).order('row_index') : { data: {}, error: null };
        return json(error || data, error ? 400 : 200);
    }
    // A file on its way: kept by this browser instead of being sent.
    const RealRequest = window.XMLHttpRequest;
    window.XMLHttpRequest = class extends RealRequest {
        open(method, url, ...more) {
            this.kept = String(url).startsWith(`${HOST}storage/v1/object/`) ? decodeURIComponent(String(url).split('/').slice(7).join('/')) : null;
            if (!this.kept) return super.open(method, url, ...more);
        }
        setRequestHeader(...a) { if (!this.kept) super.setRequestHeader(...a); }
        get status() { return this.kept ? this.done || 0 : super.status; }
        get responseText() { return this.kept ? '{}' : super.responseText; }
        abort() { if (!this.kept) return super.abort(); this.stopped = true; this.onloadend?.(); this.onabort?.(); }
        async send(body) {
            if (!this.kept) return super.send(body);
            const path = this.kept.replace(/^(assignment|exam)-uploads\//, ''), steps = 12;
            for (let i = 1; i <= steps; i++) { await pause(70); if (this.stopped) return; this.upload.onprogress?.({ lengthComputable: true, loaded: body.size * i / steps, total: body.size }); }
            await files.put(path, body);
            load();
            const f = db.uploads.find(u => u.path === path);
            if (f) { db.uploads.filter(u => u !== f && u.box === f.box && u.person === f.person && u.slot === f.slot && u.at).forEach(u => { u.newer++; }); Object.assign(f, { at: iso(now()), mime: body.type, etag: hash(await body.slice(0, 200000).text()) + body.size }); }
            const x = db.examFiles?.find(u => u.path === path);
            if (x) x.at = iso(now());
            save();
            this.done = 200; this.onloadend?.(); this.onload?.();
        }
    };

    load();
    window.SyllabaseDemo = {
        PEOPLE, PASSWORD, face, me, say, request, restart, slug,
        signIn: key => signIn(PEOPLE[key]), signOut: () => local.api.removeItem(KEY),
        role() { const a = account(me()?.email); return me() ? a ? { admin: 'Administrator', lecturer: 'Lecturer', student: 'Teaching assistant' }[a.role] : 'Student' : ''; },
        // The open quiz, for whoever is on the exam page: the student's own number and its password.
        quiz() { load(); const e = db.exams.find(x => x.id === CLASS_QUIZ); if (!e || !isOpen(e) || e.sign_in !== 'student_id' || !e.password) return null; const email = me()?.email, s = db.students.find(x => same(x, e.sheet_name, e.is_archive) && x.email === (email || mail(STUDENT))); return s && s.student_no ? { label: e.label, name: s.full_name, student_no: s.student_no, password: e.password, done: !!handedIn(e, studentKey(s)) } : null; }
    };
})();
