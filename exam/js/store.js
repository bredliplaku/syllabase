/* ==========================================================================
   store.js — the student page's connection to the exam database (/exam/).

   Every read and write goes through the public.exam_* database functions,
   which check the caller themselves:
   - Google sign-in: the one of all Syllabase pages (../js/account.js). Class
     lists are matched by email.
   - Student ID sign-in: a token from exam_student_sign_in, for the course of
     the exam whose password was used, valid until shortly after that exam ends.
     While there is one, it counts and not a Google sign-in in this browser.
   - A second client never carries the Google sign-in. Anonymous exams use it, so
     those requests can't be tied to a signed-in student; Student ID ones too, so
     they are only ever the student whose number was given.
   Submissions carry the attempt's submit key, so answers kept on the device
   while the connection was gone are taken once it is back, signed in or not.

   Plain (non-module) script: examStore is a window global. Load it after the
   Supabase library, ../js/config.js and ../js/account.js, and before js/scripts.js.
   ========================================================================== */

const examStore = (() => {
    const cfg = window.TEACHING_CONFIG;
    const projectRef = new URL(cfg.supabaseUrl).hostname.split('.')[0];
    const STUDENT_KEY = 'examStudentSession'; // localStorage: { token, expires_at, name, student_no, own }
    const forgetStudent = () => { try { localStorage.removeItem(STUDENT_KEY); } catch { } };
    // Back from Google: the sign-in comes in the address's #fragment. Noted now, because the
    // Supabase library takes it and leaves a bare "#" (location.hash = '').
    const returnedFromSignIn = /access_token|error/.test(location.hash);
    if (/access_token/.test(location.hash)) forgetStudent(); // signed in with Google now

    // The server's clock. A student's computer can be set to the wrong time or time zone (one
    // showed thousands of hours left), so exams are timed by the server: the Date header of
    // every response (to the second), and server_now in the exam functions' answers (to the
    // millisecond). The difference is kept in the browser, so a reload without a connection
    // still has it.
    const CLOCK_KEY = 'examClockOffset';
    let clock = (() => {
        try {
            const saved = JSON.parse(localStorage.getItem(CLOCK_KEY) || 'null');
            return Number.isFinite(saved?.offset) ? saved : { offset: 0, precise: 0 };
        } catch { return { offset: 0, precise: 0 }; }
    })();
    // The computer's clock can also be changed while the page is open: Windows setting a lab
    // computer's clock right (several there run hours behind), or someone setting it by hand.
    // The difference to the server was measured with the old time, so the exam's time would
    // jump with it. One student's quiz ended 31 minutes early that way on 2026-11-13: her
    // clock was put forward, and the time was up at once. performance.now() keeps counting
    // whatever the clock does, so when the two disagree by more than 2 seconds the clock was
    // changed (or the computer slept): the difference makes up for the jump, and the server's
    // next answer (asked for at once, onClockJump) measures it again.
    const JUMP_MS = 2000;
    let wallAt = Date.now(), monoAt = performance.now();
    const jumpListeners = [];
    function followClock() {
        const wall = Date.now(), mono = performance.now();
        const jump = (wall - wallAt) - (mono - monoAt);
        wallAt = wall;
        monoAt = mono;
        if (Math.abs(jump) < JUMP_MS) return;
        clock = { offset: clock.offset - jump, precise: 0 }; // any answer's time counts again
        try { localStorage.setItem(CLOCK_KEY, JSON.stringify(clock)); } catch { }
        jumpListeners.forEach(listener => { try { listener(jump); } catch { } });
    }
    setInterval(followClock, 1000);
    const offsetNow = () => { followClock(); return clock.offset; };

    // sentMono: performance.now() when it was sent; a request the clock changed during says
    // nothing reliable.
    function noteServerTime(serverMs, sentAt, receivedAt, precise, sentMono) {
        followClock();
        if (!Number.isFinite(serverMs) || receivedAt - sentAt > 30000) return;
        if (Number.isFinite(sentMono) && Math.abs((receivedAt - sentAt) - (performance.now() - sentMono)) > 1000) return;
        // The header's second is cut short: the server's time was within the next second.
        const offset = Math.round(serverMs + (precise ? 0 : 500) - (sentAt + receivedAt) / 2);
        // A precise reading stands for 10 minutes, unless a header says the clock has moved.
        if (!precise && Date.now() - clock.precise < 600000 && Math.abs(offset - clock.offset) < 2500) return;
        clock = { offset, precise: precise ? Date.now() : clock.precise };
        try { localStorage.setItem(CLOCK_KEY, JSON.stringify(clock)); } catch { }
    }
    // Whether the server answers: a request that fails to get through (no internet behind the
    // Wi-Fi, the server unreachable) says no, the next one that gets an answer says yes.
    let reachable = true;
    const reachListeners = [];
    function noteReachable(ok) {
        if (ok === reachable) return;
        reachable = ok;
        reachListeners.forEach(listener => { try { listener(ok); } catch { } });
    }

    // A request that gets no answer within this long counts as no connection (the hall's Wi-Fi
    // that holds a request for minutes): a submission then waits in the outbox, which sends it as
    // soon as the server answers again, and check-ins don't pile up.
    const REQUEST_TIMEOUT_MS = 45 * 1000;
    async function clockFetch(input, init = {}) {
        const sentAt = Date.now(), sentMono = performance.now();
        let response, timedOut = false, timer = 0;
        let options = init;
        if (!init.signal && typeof AbortController === 'function') {
            const controller = new AbortController();
            timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);
            options = { ...init, signal: controller.signal };
        }
        try {
            response = await fetch(input, options);
        } catch (error) {
            if (timedOut) {
                noteReachable(false);
                throw new TypeError('Failed to fetch: the server did not answer in time');
            }
            if (error?.name !== 'AbortError') noteReachable(false);
            throw error;
        } finally {
            clearTimeout(timer);
        }
        noteReachable(true);
        noteServerTime(Date.parse(response.headers.get('date') || ''), sentAt, Date.now(), false, sentMono);
        return response;
    }

    // The page is from before js/account.js, kept by the browser for some minutes: fetched again, once.
    if (!window.Account && performance.getEntriesByType('navigation')[0]?.type !== 'reload') location.reload();
    // This page had a Google sign-in of its own until 2026-12-25, last used at examLastActive.
    try { Account.adopt('exam', Number(localStorage.getItem('examLastActive')) || 0); } catch { }
    const sb = Account.use(supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { flowType: 'implicit', storageKey: Account.KEY, detectSessionInUrl: true, persistSession: true },
        global: { fetch: clockFetch },
    }));
    const anonymous = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { storageKey: `sb-${projectRef}-exam-anonymous`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: clockFetch },
    });

    function studentSession() {
        try {
            const s = JSON.parse(localStorage.getItem(STUDENT_KEY) || 'null');
            if (s?.token && Date.parse(s.expires_at) > Date.now() + offsetNow()) return s;
        } catch { }
        forgetStudent();
        return null;
    }
    const token = () => studentSession()?.token || null;

    // This browser, for "one device at a time": kept, so a reload or a reboot is the same device.
    const DEVICE_KEY = 'examDeviceId';
    let device = null;
    function deviceId() {
        if (device) return device;
        try { device = localStorage.getItem(DEVICE_KEY); } catch { }
        if (!device) {
            device = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            try { localStorage.setItem(DEVICE_KEY, device); } catch { }
        }
        return device;
    }

    // An error carries offline = true when the request never reached the server.
    async function call(client, fn, args, again = false) {
        let result;
        const sentAt = Date.now(), sentMono = performance.now();
        try {
            result = await client.rpc(fn, args);
        } catch (e) {
            throw Object.assign(new Error('No connection. Check the internet and try again.'), { offline: true });
        }
        const { data, error } = result;
        if (data?.server_now) noteServerTime(Date.parse(data.server_now), sentAt, Date.now(), true, sentMono);
        if (error && client === sb && !again && await Account.renew(error)) return call(client, fn, args, true);
        if (error) {
            const offline = !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed/i.test(error.message || '');
            throw Object.assign(new Error(offline ? 'No connection. Check the internet and try again.' : (error.message || 'Something went wrong. Please try again.')),
                { offline, code: error.code, hint: error.hint });
        }
        return data;
    }

    // As whoever is signed in: with a student ID, or with Google.
    const signedIn = (fn, args) => { const t = token(); return call(t ? anonymous : sb, fn, { ...args, p_token: t }); };
    // Whether a named exam's student (details: examDetails) is the one signed in. Someone else may
    // have signed in since, in another tab or at a shared computer.
    function isTaker(details) {
        const student = details.Student || {}, s = studentSession();
        return s ? !!student.student_no && s.student_no === student.student_no
            : !!student.email && Account.user?.email === student.email.toLowerCase();
    }
    // As the one taking the exam: an anonymous one by its own session, a named one by the sign-in,
    // never someone else's.
    async function asTaker(details, fn, args) {
        if (details.Kind === 'anonymous') return call(anonymous, fn, { ...args, p_token: details.Token });
        if (!isTaker(details)) throw Object.assign(new Error('You were signed out. Reload the page and sign in again'), { signedOut: true });
        return signedIn(fn, args);
    }

    // A file answer, straight to Storage at the path exam_upload_start gave (its policy lets
    // that one file in). A plain request rather than the client's, for the progress.
    function uploadFile(target, file, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            const path = target.path.split('/').map(encodeURIComponent).join('/');
            xhr.open('POST', `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(target.bucket)}/${path}`);
            xhr.setRequestHeader('apikey', cfg.supabaseAnonKey);
            xhr.setRequestHeader('Authorization', `Bearer ${cfg.supabaseAnonKey}`);
            xhr.setRequestHeader('x-upsert', 'false');
            xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
            xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 300) return resolve();
                let message = '';
                try { message = JSON.parse(xhr.responseText).message || ''; } catch { }
                reject(new Error(message || `The upload was refused (${xhr.status})`));
            };
            xhr.onerror = () => reject(new Error('The upload failed. Check the connection and try again'));
            xhr.send(file);
        });
    }

    return {
        returnedFromSignIn,
        // Now, by the server's clock (ms): what exam times are compared with.
        now: () => { const offset = offsetNow(); return Date.now() + offset; },
        // How far this computer's clock is behind the server's (ms; negative: ahead).
        clockOffset: offsetNow,
        // The computer's clock was changed (jump: by how much, ms).
        onClockJump: listener => jumpListeners.push(listener),
        // The server's time now, before something is decided by it (a saved exam past its end?):
        // the offset kept in the browser is from before the page opened, and the clock may have
        // been changed since (a lab computer set right at its start). Waits a few seconds at most.
        // A check-in without a sign-in or an exam: it changes nothing, and answers server_now
        // (the auth server's health would do, but browsers can't read its Date header).
        syncClock: (ms = 4000) => Promise.race([
            call(anonymous, 'exam_heartbeat', { p_token: null, p_device: deviceId(), p_exam_id: null, p_draft: null }).then(() => true, () => false),
            new Promise(resolve => setTimeout(resolve, ms, false)),
        ]),
        // { via: 'student_id', name, student_no, own } | { via: 'google', email, name, picture } | null
        async currentUser() {
            const s = studentSession();
            if (s) return { via: 'student_id', name: s.name, student_no: s.student_no, own: !!s.own, email: '' };
            if (returnedFromSignIn) await sb.auth.getSession(); // read from the address first
            return Account.user ? { via: 'google', ...Account.user } : null;
        },

        async signInWithGoogle() {
            await Account.signIn(window.location.origin + window.location.pathname);
        },

        // own: by the student whose Google sign-in this browser has.
        async signInWithStudentId(studentNo, password, own = false) {
            const data = await call(anonymous, 'exam_student_sign_in', { p_student_no: studentNo, p_password: password, p_device: deviceId() });
            localStorage.setItem(STUDENT_KEY, JSON.stringify({ ...data, own }));
            return data;
        },

        // The Student ID sign-in ends, and with google the Google one too, on all pages. Exams in
        // progress stay this device's (only the lecturer lets one move). Nobody waits long for the
        // server's answer: here it is over at once.
        async signOut({ google = true } = {}) {
            const t = token();
            forgetStudent();
            const told = call(anonymous, 'exam_sign_out', { p_token: t, p_device: deviceId() }).catch(() => { });
            if (google && Account.user) await Account.signOut();
            await Promise.race([told, new Promise(resolve => setTimeout(resolve, 3000))]);
        },
        // An anonymous exam left: no longer open on this device. Whoever is signed in stays.
        leaveExam: () => { call(anonymous, 'exam_sign_out', { p_token: null, p_device: deviceId() }).catch(() => { }); },
        // The Student ID sign-in is over (the server says so): forget it here.
        forgetStudentSession: forgetStudent,
        // The server keeps the sign-in going for as long as an exam runs (exam_heartbeat).
        extendStudentSession(until) {
            const s = studentSession();
            if (!s || !until || Date.parse(until) <= Date.parse(s.expires_at)) return;
            try { localStorage.setItem(STUDENT_KEY, JSON.stringify({ ...s, expires_at: until })); } catch { }
        },
        token,
        deviceId,
        isTaker,

        // --- Signed in ---
        async dashboard() {
            const answer = await signedIn('exam_dashboard', {});
            if (answer?.signed_in_by === 'google') Account.learn({ lists: answer.courses }); // the homepage's too
            return answer;
        },
        startExam: (examId, password) => signedIn('exam_start', { p_exam_id: examId, p_password: password || null, p_device: deviceId() }),
        myResult: examId => signedIn('exam_my_result', { p_exam_id: examId }),

        // --- The exam being taken (details: examDetails) ---
        // Every 30 seconds, and while signed in with a student ID (without details): keeps both
        // going, with the answers so far.
        async heartbeat(details, draft) {
            const args = { p_device: deviceId(), p_exam_id: details?.ExamId || null, p_draft: draft || null };
            return details ? asTaker(details, 'exam_heartbeat', args) : signedIn('exam_heartbeat', args);
        },
        // As it is now (its questions or time may have changed), for the device taking it.
        current: details => asTaker(details, 'exam_current', { p_exam_id: details.ExamId, p_device: deviceId() }),
        images: details => asTaker(details, 'exam_images', { p_exam_id: details.ExamId }),
        // A file answer: where it may go (question: its position in the exam, from 1), then the file.
        startUpload: (details, question, file) => asTaker(details, 'exam_upload_start', {
            p_exam_id: details.ExamId, p_question: question, p_name: file.name, p_size: file.size, p_device: deviceId(),
        }),
        uploadFile,
        // The answers, by the attempt's submit key: they are its student's, whoever is signed in by
        // now. A key that was replaced (the exam opened again) is refused; then by the sign-in.
        async submitExam(details, submission) {
            const args = { p_exam_id: details.ExamId, p_submission: submission };
            if (submission.submit_key) {
                try { return await call(anonymous, 'exam_submit', { ...args, p_token: null }); }
                catch (error) { if (error.code !== '42501' || !isTaker(details)) throw error; }
            }
            return asTaker(details, 'exam_submit', args);
        },
        reachable: () => reachable,
        onReachable: listener => reachListeners.push(listener),
        noteReachable,
        // A light request (the auth server's health), to find out whether the server answers again.
        ping: () => clockFetch(`${cfg.supabaseUrl}/auth/v1/health`, { headers: { apikey: cfg.supabaseAnonKey } }).then(() => true, () => false),

        // --- Anonymous: never sent with the student's session ---
        anonymousStart: (code, password) => call(anonymous, 'exam_anonymous_start', { p_code: code, p_password: password, p_device: deviceId() }),
        anonymousSubmit: (examToken, submission) => call(anonymous, 'exam_anonymous_submit', { p_token: examToken || '', p_submission: submission }),

        // --- Lecturers: whether this Google account teaches (the course editor's own check). Not
        // answered (offline, say): as last known ---
        async teaches() {
            try {
                const teaches = !!(await call(sb, 'teaching_access', {}));
                Account.learn({ role: teaches ? 'teacher' : 'student' });
                return teaches;
            } catch { return Account.role === 'teacher'; }
        },
    };
})();
