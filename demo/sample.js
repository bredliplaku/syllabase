// Syllabase's demo: the sample itself. Every person, course, question and file here is invented.
// Its dates follow the day it is first opened: the term is in its eleventh week, one quiz is open now.
window.SyllabaseSample = (() => {
    'use strict';
    const plainName = name => name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '');
    const mail = name => `${plainName(name).replace(/ /g, '.')}@university.edu`;
    const slug = name => plainName(name).replace(/ /g, '-');
    const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const copy = v => JSON.parse(JSON.stringify(v));
    const DAY = 86400000;
    const iso = d => new Date(d).toISOString();
    const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const pad = n => String(n).padStart(2, '0');

    const LECTURERS = [['Bredli Plaku', 'bplaku', 'university', 'lecturer'], ['Eriselda Plaku', 'eriselda', 'college', 'lecturer'], ['Kejsi Zefi', 'kejsi', 'institution', 'admin']]
        .map(([name, folder, at, role], i) => ({ id: id(900 + i), name, folder, at, role, email: mail(name) }));
    const ASSISTANT = 'Braian Peza', STUDENT = 'Stela Lika';
    const NAMES = ['Stela Lika', 'Edmond Plaku', 'Katjana Bejko', 'Injacio Guri', 'Alma Pojani', 'Gerard Dedja', 'Marsed Lazri', 'Braian Peza',
        'Vilma Cani', 'Anisa Ceka', 'Çuko Aliaj', 'Hamide Doda', 'Deni Spahiu', 'Entela Bulgareci', 'Xhudi Petrela'];
    const alpha = [...NAMES].sort((a, b) => a.split(' ')[1].localeCompare(b.split(' ')[1]));
    const PASSWORD = 'demo26'; // of the quiz that is open now

    function build(home) {
        const now = new Date(), today = new Date(now); today.setHours(0, 0, 0, 0);
        const plus = (days, hour = 0, minute = 0) => { const d = new Date(today); d.setDate(d.getDate() + days); d.setHours(hour, minute, 0, 0); return d; };
        const monday = plus(-((today.getDay() + 6) % 7));
        const from = (weeks, weekday, hour = 0, minute = 0) => { const d = new Date(monday); d.setDate(d.getDate() + weeks * 7 + weekday); d.setHours(hour, minute, 0, 0); return d; };
        const start = from(-10, 0), end = from(6, 4), spring = start.getMonth() < 7;
        const year = spring ? `${start.getFullYear() - 1}-${start.getFullYear()}` : `${start.getFullYear()}-${start.getFullYear() + 1}`;
        const TERM = { semester: spring ? 'Spring Semester' : 'Fall Semester', year, startdate: ymd(start), enddate: ymd(end), type: 'Compulsory' };
        const last = year.split('-').map(y => y - 1).join('-');

        const PROGRAMMES = [['ENG', 'Engineering'], ['MAT', 'Mathematics'], ['HEA', 'Healthcare'], ['BUS', 'Business']].map(([code, name], i) => ({ id: i + 1, code, name, archived: false }));
        const link = (title, extra = '') => `${home}file.html?name=${encodeURIComponent(title)}${extra}`;
        const PDF = 'fa-regular fa-file-pdf', WORD = 'fa-regular fa-file-word', PPT = 'fa-regular fa-file-powerpoint', XLS = 'fa-regular fa-file-excel', VID = 'fa-regular fa-file-video', IMG = 'fa-regular fa-file-image', SRC = 'fa-regular fa-file-code';
        const file = (icon, title, note = '') => { const kind = `&kind=${icon.split('-').pop()}`; return ['material', icon, title, note, link(title, kind), icon === VID ? '' : link(title, `${kind}&download`)]; };
        const rules = more => ({ files: 1, types: ['.pdf', '.docx'], max_mb: 20, opens: null, due: null, late: true, again: true, times: null, keep: 3, name_mode: 'rename', name: '{id}_{name}_{title}', ...more });
        const box = (n, title, note, more) => ['project_file', 'fa-solid fa-file-arrow-up', title, note, '', '', '', id(n), 'upload', JSON.stringify(rules(more))];
        const COURSES = {
            Statics: {
                by: ['Bredli Plaku'], title: 'Forces and Equilibrium', colours: '#3949ab, #ffa726, #2196f3, #9c27b0, #43a047', icon: 'fa-solid fa-bridge', programmes: '1', credits: '6',
                weights: { lab1_percentage: 15, quiz1_percentage: [10, 'Done'], midterm1_percentage: [25, 'Done'], project1_percentage: 10, final_percentage: 40 },
                rows: [
                    ['announcement', 'fa-solid fa-flask', 'secondary', `${pad(plus(-1).getDate())}-${pad(plus(-1).getMonth() + 1)}-${plus(-1).getFullYear()}, 08:30`, 'Lab moved to Room 12', 'Bring your notebook and a calculator.', '', '', 'SHOW'],
                    ['button', 'Class chat', 'fa-solid fa-comments', link('Class chat', '&kind=link'), 'secondary'],
                    ['button', 'Lab booking', 'fa-solid fa-flask', link('Lab booking', '&kind=link'), 'tertiary'],
                    ['module', '10', 'Trusses', 'fa-solid fa-bridge', '10', 'show'],
                    file(PPT, 'Lecture slides', 'Joints, members and loads'), file(PDF, 'Practice problems', '12 problems with answers'), file(VID, 'Paper bridge', 'Video, 4 minutes'), file(XLS, 'Load test data', 'For the lab'),
                    ['funfact', 'The Eiffel Tower is held together by 2.5 million rivets.'],
                    ['module', '9', 'Beams', 'fa-solid fa-ruler-horizontal', '9', 'hide'],
                    file(PPT, 'Lecture slides', 'Supports and reactions'), file(PDF, 'Worked examples', 'Step by step'), file(WORD, 'Worksheet', 'To fill in at home'),
                    ['module', '8', 'Equilibrium', 'fa-solid fa-scale-balanced', '8', 'hide'],
                    file(PPT, 'Lecture slides', 'Three equations, one idea'), file(PDF, 'Free-body diagrams', 'How to draw them'), file(IMG, 'Poster', 'For the wall'),
                    ['module', '7', 'Friction', 'fa-solid fa-arrows-left-right', '7', 'hide'], file(PPT, 'Lecture slides'), file(PDF, 'Friction table'),
                    ['module', '6', 'Moments', 'fa-solid fa-rotate-right', '6', 'hide'], file(PPT, 'Lecture slides'), file(PDF, 'Levers'),
                    ['module', '5', 'Forces and Vectors', 'fa-solid fa-ruler-combined', '5', 'hide'], file(PPT, 'Lecture slides'), file(PDF, 'Formula sheet', 'Two pages'),
                    ['project', '9.5', 'Beam Lab', 'fa-solid fa-flask-vial', '', 'show', 'lab1_percentage', ''],
                    ['project_description', 'Load a beam at five points and measure how far it bends. Then plot your results.'],
                    box(701, 'Beam report', 'One report each.', { due: iso(plus(4, 23, 59)) }),
                    ['project', '8.5', 'Bridge Model', 'fa-solid fa-bridge', '', 'hide', 'project1_percentage', ''],
                    ['project_description', 'Build a bridge from paper that carries one kilogram.'],
                    box(702, 'Bridge drawings', 'One file for the group.', { types: ['.pdf', '.zip', '.png', '.jpg'], max_mb: 50, late: false, due: iso(plus(18, 23, 59)) }),
                    ['project_group', 'Arch bridge', '', 'Anisa Ceka', 'Gerard Dedja', 'Hamide Doda'],
                    ['project_group', 'Truss bridge', '', 'Braian Peza', 'Alma Pojani', 'Deni Spahiu'],
                    ['project_group', 'Hanging bridge', '', 'Entela Bulgareci', 'Marsed Lazri', 'Xhudi Petrela']
                ]
            },
            C_Programming: {
                by: ['Bredli Plaku'], title: 'Programming Basics', colours: '#00796b, #ef6c00, #26a69a, #00897b, #558b2f', icon: 'fa-solid fa-code', programmes: '1,2', credits: '6',
                weights: { hw1_percentage: 20, midterm1_percentage: 30, final_percentage: 50 },
                rows: [['module', '6', 'Loops', 'fa-solid fa-rotate', '6', 'show'], file(PPT, 'Lecture slides', 'for, while and do-while'), file(PDF, 'Exercises', '20 short programs'), file(SRC, 'Starter code', 'Open it and run it'),
                    ['module', '5', 'If and Else', 'fa-solid fa-code-branch', '5', 'hide'], file(PPT, 'Lecture slides'), file(PDF, 'Exercises'),
                    ['module', '4', 'Variables', 'fa-solid fa-box', '4', 'hide'], file(PPT, 'Lecture slides'), ['module', '3', 'Your First Program', 'fa-solid fa-terminal', '3', 'hide'], file(PPT, 'Lecture slides'),
                    ['project', '6.5', 'Homework', 'fa-solid fa-laptop-code', '', 'show', 'hw1_percentage', ''], ['project_description', 'Write a program that guesses a number between 1 and 100.'],
                    box(703, 'Guessing game', 'Your code, in one file.', { types: ['.c', '.zip', '.txt'], max_mb: 5, due: iso(plus(9, 23, 59)) })]
            },
            Artificial_Intelligence: {
                by: ['Bredli Plaku'], title: 'Machines That Learn', colours: '#6a1b9a, #ffa000, #ab47bc, #8e24aa, #43a047', icon: 'fa-solid fa-robot', programmes: '1,2', credits: '4', type: 'Elective',
                weights: { hw1_percentage: 40, project1_percentage: 60 },
                rows: [['module', '5', 'Neural Networks', 'fa-solid fa-circle-nodes', '5', 'show'], file(PDF, 'Reading', 'Eight pages'), file(VID, 'A network learns', 'Video, 9 minutes'), file(IMG, 'Examples', 'From last year'),
                    ['module', '4', 'Decision Trees', 'fa-solid fa-sitemap', '4', 'hide'], file(PDF, 'Reading'), ['module', '3', 'Search', 'fa-solid fa-magnifying-glass', '3', 'hide'], file(PDF, 'Reading')]
            },
            Calculus: {
                by: ['Eriselda Plaku'], title: 'Derivatives and Integrals', colours: '#2e7d32, #f9a825, #00897b, #558b2f, #43a047', icon: 'fa-solid fa-square-root-variable', programmes: '1,2', credits: '6',
                weights: { hw1_percentage: 30, midterm1_percentage: 20, final_percentage: 50 },
                rows: [['module', '7', 'Derivatives', 'fa-solid fa-chart-line', '7', 'show'], file(PPT, 'Lecture slides', 'The slope at one point'), file(IMG, 'Graphs', 'Drawn step by step'), file(PDF, 'Exercises', 'One page'),
                    ['module', '6', 'Limits', 'fa-solid fa-arrow-right-to-bracket', '6', 'hide'], file(PPT, 'Lecture slides'), ['module', '5', 'Functions', 'fa-solid fa-wave-square', '5', 'hide'], file(PPT, 'Lecture slides')]
            },
            Statistics: {
                by: ['Eriselda Plaku'], title: 'Data and Chance', colours: '#00838f, #ef6c00, #26c6da, #0097a7, #43a047', icon: 'fa-solid fa-chart-column', programmes: '2', credits: '6',
                weights: { hw1_percentage: 30, final_percentage: 70 }, rows: [['module', '3', 'Averages', 'fa-solid fa-chart-column', '3', 'show'], file(PPT, 'Lecture slides'), ['module', '2', 'Reading a Chart', 'fa-solid fa-chart-pie', '2', 'hide'], file(PDF, 'Exercises')]
            },
            Nursing: {
                by: ['Kejsi Zefi'], title: 'Nursing and Healthcare', colours: '#c2185b, #f9a825, #8e24aa, #d81b60, #43a047', icon: 'fa-solid fa-heart-pulse', programmes: '3', credits: '5',
                weights: { lab1_percentage: 40, final_percentage: 60 },
                rows: [['module', '8', 'First Aid', 'fa-solid fa-kit-medical', '8', 'show'], file(PDF, 'Handbook', 'Six pages'), file(IMG, 'Bandages', 'Step by step'), file(VID, 'Recovery position', 'Video, 7 minutes'),
                    ['module', '7', 'Vital Signs', 'fa-solid fa-heart-pulse', '7', 'hide'], file(PDF, 'Handbook'), ['module', '6', 'Hygiene', 'fa-solid fa-hands-bubbles', '6', 'hide'], file(PDF, 'Handbook')]
            },
            Business: {
                by: ['Kejsi Zefi'], title: 'Introduction to Business', colours: '#d84315, #ffb300, #ff7043, #e64a19, #43a047', icon: 'fa-solid fa-briefcase', programmes: '4', credits: '5',
                weights: { hw1_percentage: 50, final_percentage: 50 },
                rows: [['module', '4', 'Marketing', 'fa-solid fa-bullhorn', '4', 'show'], file(PDF, 'Case study', 'A small bakery'), file('fa-regular fa-file-audio', 'Interview', 'Audio, 3 minutes'), file(VID, 'A good advert', 'Video, 5 minutes'),
                    ['module', '3', 'Prices', 'fa-solid fa-tags', '3', 'hide'], file(PDF, 'Exercises'), ['module', '2', 'Your First Idea', 'fa-solid fa-lightbulb', '2', 'hide'], file(PDF, 'Exercises')]
            },
            Statics_Last: {
                by: ['Bredli Plaku'], archive: true, code: 'Statics', title: 'Forces and Equilibrium', year: last, colours: '#3949ab, #ffa726, #2196f3, #9c27b0, #43a047', icon: 'fa-solid fa-bridge', programmes: '1', credits: '6',
                weights: { midterm1_percentage: 40, final_percentage: 60 }, rows: [['module', '2', 'Forces', 'fa-solid fa-ruler-combined', '2', 'show'], file(PPT, 'Lecture slides'), ['module', '1', 'Units', 'fa-solid fa-ruler', '1', 'hide'], file(PPT, 'Lecture slides')]
            }
        };
        const stamp = `${spring ? 'Spring' : 'Fall'}${last.split('-').map(y => String(y).slice(2)).join('')}`;
        COURSES[`Statics_${stamp}`] = COURSES.Statics_Last; delete COURSES.Statics_Last;
        const rows = [];
        const band = { announcement: 300000, button: 400000, module: 100000, material: 100000, funfact: 100000 };
        let uid = 1, table = 0;
        for (const [sheet, c] of Object.entries(COURSES)) {
            let at = 1; table++;
            const put = (type, cells) => rows.push({ sheet_name: sheet, is_archive: !!c.archive, type, ...Object.fromEntries('bcdefghij'.split('').map((k, i) => [k, cells[i] ?? ''])), row_index: (band[type] || (type === 'metadata' ? 0 : 200000)) + at++, row_uid: `s${uid++}` });
            const old = c.archive ? { startdate: ymd(new Date(start.getTime() - 364 * DAY)), enddate: ymd(new Date(end.getTime() - 364 * DAY)) } : {};
            const meta = { ...TERM, ...old, ...(c.year ? { year: c.year } : {}), code: c.code || sheet.replace(/_/g, ' '), title: c.title, theme_colours: c.colours, header_decoration: c.icon, programmes: c.programmes, credits: c.credits, ...(c.type ? { type: c.type } : {}), ...(c.archive ? {} : { timetable1_id: '1', class1_id: String(table), timetable1_name: 'Timetable' }) };
            Object.entries(meta).forEach(([k, v]) => put('metadata', [k, v]));
            Object.entries(c.weights).forEach(([k, v]) => put('metadata', [k, String([].concat(v)[0]), Array.isArray(v) ? v[1] : '']));
            c.rows.forEach(([type, ...cells]) => put(type, cells));
        }

        // --- Accounts: who may edit what ---
        const face = name => `${home}faces/${slug(name)}.svg`;
        const accounts = LECTURERS.map(l => ({ id: l.id, email: l.email, name: l.name, custom_name: '', custom_photo: '', photo: face(l.name), role: l.role, central_owner: l.name === 'Bredli Plaku', website: `${home}${l.at}/${l.folder}/`,
            assignments: Object.entries(COURSES).filter(([, c]) => c.by.includes(l.name)).map(([sheet_name, c]) => ({ sheet_name, is_archive: !!c.archive })) }));
        accounts.push({ id: id(950), email: mail(ASSISTANT), name: ASSISTANT, custom_name: '', custom_photo: '', photo: face(ASSISTANT), role: 'student', central_owner: false, website: '', assignments: [{ sheet_name: 'Statics', is_archive: false }] });

        // --- Class lists ---
        const no = name => String(20261040 + alpha.indexOf(name) * 3 + 1);
        const student = (sheet, n) => (name, i) => ({ id: id(n + i), sheet_name: sheet, is_archive: false, student_no: no(name), full_name: name, email: mail(name), programme: ['ENG', 'MAT'][i % 2], exam_code: '', note: '', group_name: '', list_order: i });
        const students = [...alpha.map(student('Statics', 100)), ...alpha.slice(0, 9).concat(alpha.includes(STUDENT) && !alpha.slice(0, 9).includes(STUDENT) ? [STUDENT] : []).map(student('C_Programming', 130)), ...alpha.map(student('Calculus', 160))];
        const people = students.filter(s => s.sheet_name === 'Statics');

        // --- Exams ---
        const S = s => ({ points: 1, ...s });
        const POOL = [
            S({ id: 'mo1', module: 'Forces and Vectors', type: 'multiple_select', points: 2, prompt: 'Two forces, 3 N and 4 N, act at a right angle. How large is their resultant?', options: ['5 N', '7 N', '1 N', '12 N'], correct_answers: ['5 N'] }),
            S({ id: 'mo2', module: 'Forces and Vectors', type: 'numeric', points: 2, prompt: 'A force of 10 N acts at 60° to the horizontal. How large is its horizontal part?', answer: 5, tolerance: 0.1, unit: 'N' }),
            S({ id: 'mo3', module: 'Forces and Vectors', type: 'multiple_select', points: 2, prompt: 'What does the length of a force arrow show?', options: ['Its size', 'Its direction', 'Its unit', 'Its age'], correct_answers: ['Its size'] }),
            S({ id: 'mo4', module: 'Forces and Vectors', type: 'numeric', points: 2, prompt: 'What is the weight of a 2 kg box? Use $g = 9.81\\ \\mathrm{m/s^2}$.', answer: 19.62, tolerance: 0.4, unit: 'N' }),
            S({ id: 'fo1', module: 'Equilibrium', type: 'multiple_select', points: 2, prompt: 'A body is in equilibrium. What do we know about the forces on it?', options: ['They add up to zero', 'There are none', 'They all point down', 'They keep growing'], correct_answers: ['They add up to zero'] }),
            S({ id: 'fo2', module: 'Equilibrium', type: 'numeric', points: 2, prompt: 'A 12 N sign hangs from three equal cables. How much does each cable carry?', answer: 4, tolerance: 0.05, unit: 'N' }),
            S({ id: 'fo3', module: 'Equilibrium', type: 'short_answer', points: 2, prompt: 'What is the SI unit of force?', accepted_answers: ['newton', 'N', 'newtons'] }),
            S({ id: 'fo4', module: 'Equilibrium', type: 'long_answer', points: 4, prompt: 'A heavy book lies on a table and does not move. Explain why.' }),
            S({ id: 'en1', module: 'Moments', type: 'numeric', points: 2, prompt: 'A 2 kg lamp hangs 5 m from a wall. What is its moment at the wall? Use $g = 9.81\\ \\mathrm{m/s^2}$.', answer: 98.1, tolerance: 1, unit: 'N·m' }),
            S({ id: 'en2', module: 'Moments', type: 'multiple_select', points: 2, prompt: 'A 6 N force acts 3 m from a hinge. What is its moment?', options: ['18 N·m', '2 N·m', '9 N·m', '0.5 N·m'], correct_answers: ['18 N·m'] }),
            S({ id: 'en3', module: 'Moments', type: 'multiple_select', points: 2, prompt: 'Which formula gives the moment of a force?', options: ['$F \\cdot d$', '$\\tfrac{F}{d}$', '$F + d$', '$m \\cdot g$'], correct_answers: ['$F \\cdot d$'] }),
            S({ id: 'en4', module: 'Moments', type: 'short_answer', points: 2, prompt: 'What is the SI unit of a moment?', accepted_answers: ['newton metre', 'N·m', 'Nm', 'newton metres'] }),
            S({ id: 'wa1', module: 'Trusses', type: 'multiple_select', points: 2, prompt: 'What does a bar in an ideal truss carry?', options: ['Tension or compression', 'Bending', 'Twisting', 'Nothing'], correct_answers: ['Tension or compression'] }),
            S({ id: 'wa2', module: 'Trusses', type: 'numeric', points: 2, prompt: 'A bridge carries 50 N on every metre. It is 4 m long. How much does it carry in all?', answer: 200, tolerance: 2, unit: 'N' }),
            S({ id: 'wa3', module: 'Trusses', type: 'multiple_select', points: 2, prompt: 'Which shape cannot be pushed out of form?', options: ['A triangle', 'A square', 'A rectangle', 'A pentagon'], correct_answers: ['A triangle'] }),
            S({ id: 'wa4', module: 'Trusses', type: 'long_answer', points: 4, prompt: 'Most bridges are full of triangles. Explain why.' })
        ];
        const q = (...ids) => ids.map(i => copy(POOL.find(p => p.id === i))).map(({ module, ...x }) => x);
        const SETTINGS = { watermark: true, date_only: false, leave: 'cooldown', cooldown_seconds: 15, clipboard: false };
        const draw = (n, count, modules) => ({ type: 'pool', id: `pool${n}`, count, points: 2, modules, kinds: [], exclude: [] });
        const exam = (n, more) => ({ id: id(n), sheet_name: 'Statics', is_archive: false, group_plan: null, base: 100, sign_in: 'student_id', shuffle_questions: true, visible: true, results_published: false, settings: SETTINGS, created_at: iso(start), updated_at: iso(plus(-20)), hall: 'Room 4', grading_key: '', weight: null, ...more });
        const exams = [
            exam(503, { label: 'Quiz', type: 'quiz', starts_at: iso(from(-6, 1, 10)), duration_minutes: 20, weight: 10, grading_key: 'quiz1_percentage', results_published: true, password: 'comet-27', questions: q('mo1', 'mo2', 'mo3', 'fo3', 'fo2') }),
            exam(502, { label: 'Midterm', type: 'midterm_exam', starts_at: iso(from(-2, 1, 10)), duration_minutes: 60, weight: 25, grading_key: 'midterm1_percentage', password: 'orbit-51', questions: q('mo1', 'mo2', 'mo4', 'fo1', 'fo2', 'fo3', 'en1', 'en2', 'en4', 'wa1', 'wa2', 'fo4') }),
            exam(504, { label: 'Practice Quiz', type: 'quiz', starts_at: iso(now.getTime() - 5 * 60000), duration_minutes: 90, hall: 'Anywhere', sign_in: 'google', password: '', settings: { ...SETTINGS, cooldown_seconds: 5 },
                questions: [{ id: 'pq00', type: 'text_only', prompt: 'A short quiz to see how an exam feels. Nothing here is graded for real.' }, ...q('mo1', 'fo2', 'en3', 'wa3', 'fo3'),
                    { id: 'pq10', type: 'true_false', points: 1, prompt: 'A body at rest has no forces on it.', answer: false }, ...q('wa4')] }),
            exam(501, { label: 'Final Exam', type: 'final_exam', starts_at: iso(from(3, 1, 10)), duration_minutes: 60, hall: 'Computer Lab', weight: 40, grading_key: 'final_percentage', password: 'quartz26',
                questions: [draw(1, 2, ['Forces and Vectors']), draw(2, 2, ['Equilibrium']), draw(3, 2, ['Moments']), draw(4, 2, ['Trusses'])] }),
            exam(505, { sheet_name: 'C_Programming', label: 'Class Quiz', type: 'quiz', starts_at: iso(now.getTime() - 5 * 60000), duration_minutes: 90, hall: 'Lab 3', password: PASSWORD, settings: { ...SETTINGS, cooldown_seconds: 5 },
                questions: [
                    { id: 'cp01', type: 'multiple_select', points: 2, prompt: 'Which loop always runs at least once?', options: ['do-while', 'while', 'for', 'None of them'], correct_answers: ['do-while'] },
                    { id: 'cp02', type: 'true_false', points: 1, prompt: 'Every C program starts in the function `main`.', answer: true },
                    { id: 'cp03', type: 'numeric', points: 2, prompt: 'How many times does this loop run?\n`for (int i = 0; i < 10; i++)`', answer: 10, tolerance: 0 },
                    { id: 'cp04', type: 'fill_blanks', points: 2, prompt: 'Complete the loop so that it counts from 1 to 5.', template: 'for (int i = [[]]; i <= [[]]; i++)', answer: [['1'], ['5']] },
                    { id: 'cp05', type: 'code', points: 5, prompt: 'Write a program that prints the numbers from 1 to 5.', language: 'c', content: '#include <stdio.h>\n\nint main(void) {\n    \n    return 0;\n}' }] })
        ];
        const right = { mo1: '5 N', mo4: '19.6', fo1: 'They add up to zero', fo2: '4', fo3: 'newton', en1: '98.1', en2: '18 N·m', mo2: '5', mo3: 'Its size', en4: 'newton metre', en3: '$F \\cdot d$', wa3: 'A triangle', pq10: 'False', wa1: 'Tension or compression', wa2: '200' };
        const wrong = { mo1: ['12 N', '7 N'], mo4: ['9.81', '39.2'], fo1: ['There are none', 'They all point down'], fo2: ['36', '9'], fo3: ['joule', 'pascal'], en1: ['10', '49'], en2: ['9 N·m', '2 N·m'], mo2: ['8.7', '10'], mo3: ['Its direction', 'Its unit'], en3: ['$F + d$', '$F + d$'], wa3: ['A square', 'A rectangle'], pq10: ['True', 'True'] };
        const TEXTS = ['Its weight pulls it down and the table pushes it up just as hard. The two cancel out, so it stays still.', 'The table holds it up with a force equal to its weight, so the forces add up to zero.',
            'Two forces act on it: its weight and the push of the table. They are equal and opposite, so nothing moves.', 'The table pushes back, so it stays where it is.', 'It is too heavy to move.'];
        // Who got what wrong. Two of them share three mistakes that nobody else made.
        const SHEET = Object.fromEntries(Object.entries({ Edmond: [{ mo4: '9.81' }, 3], Hamide: [{ en1: '10', en2: '9 N·m', wa2: '54' }], Injacio: [{ mo4: '39.2', en2: '2 N·m', fo2: '36' }, 3], Xhudi: [{}, 3], Katjana: [{ en1: '49', wa2: '54' }, 3], Vilma: [{ mo4: '9.81', fo2: '36', en2: '9 N·m', en4: 'newton' }],
            Entela: [{}], Anisa: [{ fo2: '9', wa2: '46' }], Stela: [{ en2: '0.5 N·m' }, 3], Braian: [{ mo1: '7 N', mo4: '39.2', en1: '10', wa2: '54', fo3: 'joule' }, 3], Çuko: [{ fo3: 'pascal', en1: '49', mo2: '8.7' }, 3], Deni: [{ fo1: 'There are none', en1: '10', wa1: 'Bending' }],
            Marsed: [{ mo4: '4.9', fo2: '0.25', en1: '7', wa2: '12.5' }, 2], Gerard: [{ mo4: '4.9', fo2: '0.25', en1: '7', wa2: '12.5' }, 2], Alma: [{}, 3] }).map(([k, [slip, essay = 4]]) => [k, { slip, essay }]));
        const dice = (a, b) => { let t = (a * 7919 + b * 104729 + 12345) | 0; t = Math.imul(t ^ (t >>> 15), 1 | t); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        // Handed in by everyone. mode: 'graded', or 'auto' (written answers still to read).
        const handIn = (e, mode, n0, who = people) => who.map((s, i) => {
            const answers = {}, questionGrades = {}; let total = 0, max = 0;
            e.questions.forEach((x, k) => {
                const n = k + 1;
                if (x.type === 'text_only') { answers[`ans-${n}`] = '[TEXT_ONLY_NO_ANSWER_REQUIRED]'; return; }
                const plan = SHEET[s.full_name.split(' ')[0]], slip = n0 === 2 ? plan.slip[x.id] : dice(i + 1, k + n0) < 0.16 ? wrong[x.id][(i + k) % 2] : undefined;
                max += x.points;
                const points = x.type === 'long_answer' ? plan.essay : slip === undefined ? x.points : 0;
                answers[`ans-${n}`] = x.type === 'long_answer' ? (plan.essay === 4 ? TEXTS[i % 3] : TEXTS[plan.essay === 3 ? 3 : 4]) : slip === undefined ? right[x.id] : slip;
                if (mode === 'graded' || x.type !== 'long_answer') { questionGrades[`q-${n}`] = { points, status: points === x.points ? 'correct' : points ? 'partial' : 'incorrect', comment: '' }; total += points; }
                else questionGrades[`q-${n}`] = { points: '', status: 'ungraded', comment: '' };
            });
            const at = iso(mode === 'raw' ? now.getTime() - (i + 1) * 70000 : Date.parse(e.starts_at) + e.duration_minutes * (0.55 + 0.4 * dice(i, 5)) * 60000), left = i === 4 ? 2 : i === 9 ? 1 : 0, graded = mode === 'graded';
            return { id: id(3000 + n0 * 100 + i), exam_id: e.id, student_id: s.id, student_no: s.student_no, student_name: s.full_name, student_email: s.email, exam_code: null, submitted_at: at, answers, fingerprint: { platform: 'Windows' },
                activity: { count: left, total_seconds: left * 7, leaves: Array.from({ length: left }, (_, k) => ({ from: iso(Date.parse(at) - (k + 2) * 260000), to: iso(Date.parse(at) - (k + 2) * 260000 + 7000), seconds: 7, how: 'tab' })), brief: 0, allowed: 0, cooldown: true, cooldown_seconds_total: left * 15 },
                network: [{ ip: `10.0.4.${20 + i}`, device: `d${i}`, agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0 Safari/537.36', first: e.starts_at, last: at, calls: 30 }], auto_submitted: false, late: false, status: graded ? 'graded' : 'submitted',
                grades: mode === 'raw' ? null : { totalScore: total.toFixed(1), maxScore: max, percentage: `${(total / max * 100).toFixed(1)}%`, gradedAt: at, gradedBy: LECTURERS[0].email, questionGrades }, graded_at: graded ? at : null, source: 'online', delivery: null, draws: null };
        });
        // The open quiz: three have finished, five are still writing.
        const others = people.filter(s => s.full_name !== STUDENT);
        const submissions = [...handIn(exams[0], 'graded', 1), ...handIn(exams[1], 'auto', 2), ...handIn(exams[2], 'raw', 3, others.slice(0, 3))];
        const attempts = others.slice(3, 8).map((s, i) => ({ exam_id: exams[2].id, who: s.student_no, device: `d${i + 40}`, sample: true, last_seen: iso(now), draft_at: iso(now), draws: null, paper: 0, returned: [], returned_at: null, move_allowed_at: null, network: [],
            draft: { answers: { 'ans-2': right.mo1 }, question_ids: exams[2].questions.map(x => x.id), integrity: { count: i === 1 ? 1 : 0, total: i === 1 ? 9 : 0, leaves: i === 1 ? [{ from: iso(now.getTime() - 100000), to: iso(now.getTime() - 91000), seconds: 9, how: 'tab' }] : [], away: null, cooldownLeft: 0, cooldownTotal: i === 1 ? 5 : 0 } } }));

        // --- Hand-ins: most of the class has sent the beam report ---
        const uploads = people.map((s, i) => {
            if (['Xhudi Petrela', 'Deni Spahiu', STUDENT].includes(s.full_name)) return null;
            const ext = i % 3 === 1 && s.full_name !== 'Gerard Dedja' ? 'docx' : 'pdf', [first, lastName] = s.full_name.split(' '), at = iso(now.getTime() - (0.2 + dice(i, 8) * 3.2) * DAY), twin = ['Marsed Lazri', 'Gerard Dedja'].includes(s.full_name);
            return { id: id(6000 + i), box: id(701), sheet_name: 'Statics', is_archive: false, person: s.id, student_no: s.student_no, student_name: s.full_name, email: s.email, slot: 1, version: 1, newer: 0, name: `${s.student_no}_${first}_${lastName}_Beam_report.${ext}`, original: ['report.pdf', 'lab final.docx', 'beam.pdf', 'final FINAL (2).pdf'][i % 4],
                size: twin ? 2254857 : Math.round((0.6 + dice(i, 3) * 6) * 1048576), mime: ext === 'pdf' ? 'application/pdf' : '', at, started: at, late: false, path: `sample/${i}`, etag: twin ? 'same' : `e${i}`, device: `d${i}`, agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0 Safari/537.36',
                facts: { author: s.full_name, last_by: s.full_name, modified: at }, test: false, deleted_at: null, deleted_by: '' };
        }).filter(Boolean);

        // --- The class timetable's page ---
        const timetable = [], line = (section, type, ...cells) => timetable.push({ row_uid: `t${timetable.length + 1}`, section, type, row_index: timetable.length + 1, ...Object.fromEntries('bcdefghij'.split('').map((k, i) => [k, cells[i] ?? ''])) });
        line('settings', 'setting', 'semester_start', ymd(start)); line('settings', 'setting', 'semester_end', ymd(end));
        line('info', 'info_item', 'fa-solid fa-building-columns', 'Main building'); line('info', 'info_item', 'fa-solid fa-clock', 'Classes start at 09:00');
        [['Engineering', 'fa-solid fa-helmet-safety', ['Year 1', 'Year 2', 'Year 3']], ['Mathematics', 'fa-solid fa-square-root-variable', ['Year 1', 'Year 2']], ['Healthcare', 'fa-solid fa-heart-pulse', ['Year 1', 'Year 2']], ['Business', 'fa-solid fa-briefcase', ['Year 1', 'Year 2']]]
            .forEach(([name, icon, classes], k) => { line('categories', 'category', name, icon, 'timetable'); classes.forEach((label, i) => line(name, 'entry', label, '1', String(k * 3 + i + 1), '')); });

        // Ids as the site makes them: at least four characters, or saving an exam gives new ones.
        const long = i => (i.length < 4 ? `q_${i}` : i), pool = copy(POOL);
        [pool, ...exams.map(e => e.questions)].forEach(all => all.forEach(x => { x.id = long(x.id); }));
        attempts.forEach(t => { t.draft.question_ids = t.draft.question_ids.map(long); });

        return { rows, programmes: PROGRAMMES, accounts, students, codes: [], exams, submissions, attempts, sessions: {}, reviews: [], pools: { Statics: pool }, images: {}, uploads, timetable, bin: [], next: 1 };
    }

    // One class's week, as the timetable service answers: days to choose from, and what is on that day.
    function week(classId) {
        const all = [['Calculus', 'Room 4', '#2e7d32', 'fa-square-root-variable'], ['Statics', 'Room 12', '#3949ab', 'fa-bridge'], ['C Programming', 'Lab 3', '#00796b', 'fa-code'], ['AI', 'Lab 2', '#6a1b9a', 'fa-robot'], ['Nursing', 'Hall', '#c2185b', 'fa-heart-pulse'], ['Business', 'Room 7', '#d84315', 'fa-briefcase'], ['Statistics', 'Room 9', '#00838f', 'fa-chart-column']];
        const c = Number(classId) || 1, today = new Date(), monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
        const chosen = Math.min((today.getDay() + 6) % 7, 4), key = `wk${c}`;
        const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((name, d) => {
            const date = new Date(monday); date.setDate(monday.getDate() + d);
            const list = [[9, 2], [12, 1], [14, 2]].filter((_, k) => (c + d * 2 + k) % 4 !== 1).map(([hour, long], k) => [`${String(hour).padStart(2, '0')}:00`, `${hour + long - 1}:50`, ...all[(c * 2 + d * 3 + k * 2) % all.length]]);
            return { name, date: date.getDate(), list };
        });
        return `<div class="tt-none" hidden><table></table></div><style>
            .wk { padding: 4px 2px 2px; text-align: left; font-family: inherit; } .wk * { box-sizing: border-box; } .wk > input { position: absolute; opacity: 0; pointer-events: none; }
            .wk-days { display: grid; grid-template-columns: repeat(5, 1fr); gap: 7px; margin-bottom: 14px; }
            .wk-days label { height: 60px; border-radius: 17px; background: rgba(120, 130, 170, .16); display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 12.5px; font-weight: 600; line-height: 1.15; cursor: pointer; }
            .wk-days b { font-size: 21px; font-weight: 800; line-height: 1.1; }
            .wk-list { display: none; }
            ${days.map((_, i) => `#${key}-${i}:checked ~ .wk-days label:nth-child(${i + 1})`).join(', ')} { background: #1d2342; color: #fff; }
            ${days.map((_, i) => `#${key}-${i}:checked ~ .wk-lists .wk-list:nth-child(${i + 1})`).join(', ')} { display: block; }
            .wk-row { display: grid; grid-template-columns: 50px 1fr; gap: 11px; margin-bottom: 9px; } .wk-time { padding-top: 10px; text-align: right; font-size: 15px; font-weight: 800; line-height: 1.25; } .wk-time small { display: block; font-size: 12.5px; font-weight: 600; opacity: .6; }
            .wk-card { min-height: 60px; border-radius: 17px; padding: 9px 15px 10px 13px; color: #fff; display: flex; align-items: center; gap: 12px; } .wk-card i { width: 25px; font-size: 19px; text-align: center; color: #fff; } .wk-card b { display: block; font-size: 16.5px; font-weight: 700; line-height: 1.2; } .wk-card small { display: block; font-size: 13px; opacity: .9; }
            </style><div class="wk">${days.map((_, i) => `<input type="radio" name="${key}" id="${key}-${i}"${i === chosen ? ' checked' : ''}>`).join('')}
            <div class="wk-days">${days.map((d, i) => `<label for="${key}-${i}">${d.name}<b>${d.date}</b></label>`).join('')}</div>
            <div class="wk-lists">${days.map(d => `<div class="wk-list">${d.list.length ? d.list.map(([a, b, name, room, colour, icon]) => `<div class="wk-row"><div class="wk-time">${a}<small>${b}</small></div><div class="wk-card" style="background:${colour}"><i class="fa-solid ${icon}"></i><div><b>${name}</b><small>${room}</small></div></div></div>`).join('') : '<p>No classes.</p>'}</div>`).join('')}</div></div>`;
    }

    return { build, week, id, mail, slug, copy, iso, LECTURERS, ASSISTANT, STUDENT, PASSWORD, PRACTICE: id(504), CLASS_QUIZ: id(505) };
})();
