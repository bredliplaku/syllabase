// Syllabase's demo: opens the site's own live pages over the sample database (backend.js), with
// one institution's words made general, and adds the demo's bar. An update to Syllabase reaches
// the demo by itself; nothing here is a copy of the site.
//   data-page        the live page this address shows, such as exam/index.html
//   data-lecturer    a lecturer's own page instead, as js/sites.js's website file opens it
(() => {
    'use strict';
    const demo = window.SyllabaseDemo, tag = document.currentScript, { page = 'index.html', lecturer = '' } = tag.dataset;
    const here = new URL('./', tag.src), live = new URL('../', here);
    // The site's pages that the demo has an address of its own for; the rest are the live ones.
    const PAGES = /^(?:|courses\/|exam\/|exam\/manage\/|timetable\/|upload\/)(?:index\.html)?$/;

    // --- One institution's own words, made general ---
    // Each pair is looked for in every page and script. A pair that is no longer found does nothing.
    const WORDS = [
        [/new URL\('\.\.\/', document\.currentScript\.src\)\.href/g, JSON.stringify(here.href), 'js/config.js'],
        [/catCompanion: true/g, 'catCompanion: false', 'js/config.js'],
        [/link\.click\(\); link\.remove\(\);/g, "link.remove(); SyllabaseDemo.say('The file that puts Syllabase on your own website comes with your institution\\'s Syllabase.');", 'js/access-settings.js'],
        // Google Drive belongs to a real account: the demo picks a sample file instead.
        [/async function (openDrivePicker|uploadToDrive)\(inp\) \{\n/g, (m, name) => `${m}  return SyllabaseDemo.pick(inp, addPickedFiles, ${name === 'uploadToDrive'});\n`, 'js/course-editor.js'],
        [/miscellaneous\/epoka_logo_vertical\.png/g, new URL('crest.png', here).href],
        [/https:\/\/eis\.epoka\.edu\.al\/publictimetable\/live\/\$\{encodeURIComponent\(lecturerId\)\}/g, `${new URL('file.html', here)}?kind=link&name=Lecturer%20timetable`],
        [/(["'])\.\.\/js\/manage-loader\.js\1/g, `"${new URL('js/manage-loader.js', live)}"`, 'timetable/index.html'],
        [/EPOKA UNIVERSITY /g, 'YOUR INSTITUTION '], [/'EPOKA'/g, "'YOUR'"], [/'UNIVERSITY'/g, "'INSTITUTION'"],
        [/Grades for EIS/g, 'Grades list'], [/Grade in EIS/g, 'Grade from your institution'], [/reaches you through EIS\b/g, 'reaches you through your institution\'s system'.replace(/'/g, '’')],
        [/from the EIS\b|from EIS\b/g, 'from your system'], [/Paste from your system/g, 'Paste from your system'], [/EIS's order/g, 'its order'], [/[Aa]s EIS lists them/g, m => (m[0] === 'A' ? 'As listed' : 'as listed')],
        [/\b(for|in|into|to) EIS\b/g, (m, word) => `${word} your system`], [/\bEIS\b(?=[^/\n]*['"`<])/g, 'your system'],
        [/EU-FRM-[^'"`]*?Upd: \d+/g, 'Exam form, version 2'], [/@epoka\.edu\.al/g, '@university.edu'], [/>EPOKA\b/g, '>Your institution'], [/anonymous by law/g, 'anonymous'], [/Faculty of Architecture and Engineering/g, 'Faculty of Engineering']
    ];
    const general = (text, file) => WORDS.reduce((t, [from, to, only]) => (only && only !== file ? t : t.replace(from, typeof to === 'function' ? to : () => to)), text);

    // --- Addresses: the demo's own, and the live files behind them ---
    const absolute = (address, base = location.href) => { try { return new URL(address, base); } catch { return null; } };
    const inside = url => url.href.startsWith(here.href), rest = (url, root) => decodeURI(url.origin + url.pathname).slice(decodeURI(root.href).length);
    // A link to one of the site's pages stays in the demo.
    function toDemo(url) {
        if (!url || !url.href.startsWith(live.href) || inside(url) || !PAGES.test(rest(url, live))) return null;
        const at = new URL(rest(url, live), here); at.search = url.search; at.hash = url.hash; return at.href;
    }
    // A file asked for at the demo's address is the live one, or its general copy where one is ready.
    const copies = new Map();
    function toLive(address) {
        const url = absolute(address);
        if (!url) return address;
        if (/supabase-js|accounts\.google\.com\/gsi|apis\.google\.com\/js/.test(url.href)) return 'data:text/javascript,';
        if (inside(url)) { const path = rest(url, here); if (/^(js|css|exam\/(js|css)|timetable\/(js|css)|upload\/(js|css)|miscellaneous|favicon)\//.test(path) || path === 'embed.js') url.href = new URL(path, live).href + url.search; }
        return copies.get(url.origin + url.pathname) || url.href;
    }

    // --- Requests: the database's go to the sample, the site's own files to the live ones ---
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const url = absolute(input?.url || input);
        const known = url && await demo.request(url.href, init);
        if (known) return known;
        if (!url || url.origin !== location.origin) return realFetch(input, init);
        const path = inside(url) ? rest(url, here) : url.href.startsWith(live.href) ? rest(url, live) : null;
        if (path === null || (inside(url) && /^(crest|faces\/)/.test(path))) return realFetch(input, init);
        if (/(^|\/)$|\.html$/.test(path)) {
            const file = path.replace(/(^|\/)$/, '$1index.html');
            if (inside(url) && !PAGES.test(path) && file !== 'timetable/manage.html') return new Response('', { status: 404 });
            return new Response(await prepare(file), { headers: { 'content-type': 'text/html' } });
        }
        return realFetch(toLive(url.href), init);
    };
    // The same for scripts and styles the pages add themselves.
    for (const [type, key] of [[HTMLScriptElement, 'src'], [HTMLLinkElement, 'href']]) {
        const real = Object.getOwnPropertyDescriptor(type.prototype, key);
        Object.defineProperty(type.prototype, key, { ...real, set(value) { real.set.call(this, this.rel === 'icon' ? value : toLive(value)); } });
    }
    const realOpen = window.open.bind(window);
    window.open = (address, ...more) => realOpen(address ? toDemo(absolute(address)) || address : address, ...more);

    // --- A live page, made ready for the demo ---
    const readText = async file => { const answer = await realFetch(new URL(file, live), { credentials: 'omit' }); if (!answer.ok) throw new Error(`${file}: ${answer.status}`); return answer.text(); };
    async function prepare(file) {
        const from = new URL(file, live), doc = new DOMParser().parseFromString(general(await readText(file), file), 'text/html');
        doc.querySelectorAll('#cat-companion, link[rel="manifest"], link[rel="preload"][as="script"]').forEach(n => n.remove());
        doc.querySelectorAll('script[src]').forEach(n => { if (/supabase-js|accounts\.google|apis\.google|cat-(companion|lines)|bredliplaku\.com\/js\/holidays/.test(n.getAttribute('src'))) n.remove(); });
        doc.querySelectorAll('script[src], img[src], source[src], link[href]').forEach(n => { const key = n.hasAttribute('src') ? 'src' : 'href'; n.setAttribute(key, absolute(n.getAttribute(key), from).href); });
        doc.querySelectorAll('a[href]').forEach(n => { const to = n.getAttribute('href'); if (!/^[#?]/.test(to)) n.setAttribute('href', toDemo(absolute(to, from)) || absolute(to, from).href); });
        const style = doc.createElement('link');
        style.rel = 'stylesheet'; style.setAttribute('href', new URL('demo.css', here).href);
        doc.head.append(style);
        // Its scripts, read beforehand with the words made general. Those that find their own place by their address stay.
        await Promise.all([...doc.querySelectorAll('script[src]')].map(async n => {
            const url = n.getAttribute('src');
            const own = url.startsWith(live.href), library = !own && !n.async && !n.defer && /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//.test(url);
            if (copies.has(url) || !(own || library) || /\/(manage-loader|skeleton|not-found|embed)\.js$/.test(url)) return;
            const name = own ? rest(new URL(url), live) : url, text = await (own ? readText(name) : realFetch(url).then(a => (a.ok ? a.text() : '')).catch(() => ''));
            if (text) copies.set(url, URL.createObjectURL(new Blob([own ? general(text, name) : text, `\n//# sourceURL=${url}`], { type: 'text/javascript' })));
        }));
        return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
    }

    async function mount() {
        if (lecturer) { // as on a lecturer's own website: one script tag
            await new Promise(ok => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', ok, { once: true }) : ok()));
            const script = document.createElement('script');
            script.setAttribute('data-teaching-lecturer', lecturer);
            script.src = new URL('embed.js', live).href;
            document.head.append(script);
            follow();
            return;
        }
        const html = await prepare(page);
        document.open();
        document.write(html.replace(/(<script\b[^>]*\bsrc=")([^"]+)"/g, (m, start, src) => `${start}${copies.get(src) || src}"`));
        document.close();
        follow();
    }

    // === The demo's own parts ================================================================
    const make = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const icon = { down: '<svg viewBox="0 0 12 8" width="11" aria-hidden="true"><path d="M1.500 1.500 6 6l4.500-4.500" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>', again: '<svg viewBox="0 0 20 20" width="17" aria-hidden="true"><path d="M4 10a6 6 0 1 0 2-4.500M6 2v4h4" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>', close: '<svg viewBox="0 0 14 14" width="14" aria-hidden="true"><path d="m2 2 10 10M12 2 2 12" stroke="currentColor" stroke-width="2.400" stroke-linecap="round"/></svg>' };
    const at = path => new URL(path, here).href;
    const PLACES = [['', 'Home'], ['university/bplaku/', 'Course page'], ['exam/', 'Exams'], ['timetable/', 'Timetable']];

    // The bar on top: who you are, and starting again. The pages replace their whole content as
    // they load, so it is put back when it goes.
    let bar = null;
    function show() {
        if (!document.body) return;
        if (!bar) {
            bar = make(`<div id="demo-bar" role="region" aria-label="Demo"><b>Demo</b><span class="demo-note">Sample data, nothing is real</span><button type="button" class="demo-who"></button><button type="button" class="demo-again" title="Start again with fresh sample data">${icon.again}<span>Start again</span></button></div>`);
            bar.querySelector('.demo-who').onclick = () => welcome();
            bar.querySelector('.demo-again').onclick = again;
            name();
        }
        if (!bar.isConnected) document.body.prepend(bar);
        hint();
    }
    function name() {
        const who = bar?.querySelector('.demo-who'), p = demo.me();
        if (!who) return;
        who.innerHTML = p ? `<img src="${demo.face(p.name)}" alt=""><span>${esc(demo.role())}</span>${icon.down}` : `<span>Choose who to be</span>${icon.down}`;
        who.querySelector('img')?.addEventListener('error', e => e.target.remove());
    }
    function follow() {
        show();
        let waiting = 0;
        new MutationObserver(() => { waiting ||= requestAnimationFrame(() => { waiting = 0; if (bar?.isConnected) hint(); else show(); }); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-screen'] });
        // Links the pages make later: to the site's own pages, inside the demo.
        const keep = event => { const a = event.target.closest?.('a[href]'), to = a && toDemo(absolute(a.getAttribute('href'))); if (to) a.href = to; };
        for (const type of ['pointerdown', 'focusin', 'click', 'auxclick']) document.addEventListener(type, keep, true);
        window.addEventListener('demo:person', name);
        window.addEventListener('demo:choose', event => welcome(event.detail, true));
        window.addEventListener('demo:say', event => say(event.detail));
        let seen = true; try { seen = !!sessionStorage.getItem('demo-seen'); sessionStorage.setItem('demo-seen', '1'); } catch { }
        if (!demo.me() && !seen && !lecturer && page === 'index.html') { const ready = () => (document.readyState === 'complete' ? welcome() : setTimeout(ready, 100)); ready(); }
    }
    const leave = to => { window.addEventListener('beforeunload', e => e.stopImmediatePropagation(), { capture: true }); if (to && to !== location.href) location.href = to; else location.reload(); };
    function again() {
        ask('Start again?', 'Everything you changed in this demo is undone, and the sample is new again.', 'Start again', async () => {
            const person = Object.values(demo.PEOPLE).find(p => p.email === demo.me()?.email);
            await demo.restart();
            if (person) demo.signIn(person.key);
            leave();
        });
    }

    // Who to be, and where to look around.
    function sheet(html, label, closed) {
        document.querySelector('.demo-back')?.remove();
        const el = make(`<div class="demo-back" id="demo-back"><div class="demo-sheet" role="dialog" aria-modal="true" aria-label="${label}">${html}</div></div>`), before = document.activeElement;
        const key = e => { if (e.key === 'Escape') { e.stopPropagation(); shut(); } }, shut = () => { el.remove(); before?.focus?.({ preventScroll: true }); document.removeEventListener('keydown', key, true); if (closed) closed(); };
        document.addEventListener('keydown', key, true);
        el.addEventListener('pointerdown', e => { if (e.target === el) shut(); });
        el.querySelectorAll('[data-shut]').forEach(b => { b.onclick = shut; });
        (document.fullscreenElement || document.body).append(el);
        el.querySelector('button:not(.demo-x)')?.focus({ preventScroll: true });
        return shut;
    }
    // back: where a page's own Sign in was going. Closed without choosing, the page hears what it
    // hears when someone comes back from Google with the browser's Back, so its button works again.
    function welcome(back, asked = false) {
        const mine = demo.me()?.email, closed = asked && (() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        sheet(`<button type="button" class="demo-x" data-shut aria-label="Close">${icon.close}</button>
            <h2>Try Syllabase</h2>
            <p>Course pages, exams and hand-ins for schools and universities. The people and courses are invented, so change anything you like. It all stays in this browser.</p>
            <div class="demo-people">${Object.values(demo.PEOPLE).map(p => `<button type="button" data-as="${p.key}" class="${p.email === mine ? 'on' : ''}"><img src="${demo.face(p.name)}" alt=""><span><b>${p.label}</b><small>${p.does}</small></span></button>`).join('')}</div>
            <nav class="demo-places" aria-label="Look around">${PLACES.filter(([path]) => at(path) !== location.origin + location.pathname).map(([path, label]) => `<a href="${at(path)}">${esc(label)}</a>`).join('')}</nav>`, 'Try Syllabase', closed);
        document.querySelectorAll('.demo-people button').forEach(b => { b.onclick = () => become(b.dataset.as, typeof back === 'string' ? back : ''); });
    }
    // Each person starts where their work is, unless they were on the way somewhere.
    function become(key, back) {
        demo.signIn(key);
        leave(back && absolute(back) ? toDemo(absolute(back)) || back : key === 'student' && page !== 'upload/index.html' ? at('exam/') : page === 'index.html' || page === 'exam/manage/index.html' || lecturer ? '' : at(''));
    }
    function ask(title, text, yes, then) {
        const shut = sheet(`<h2>${title}</h2><p>${text}</p><div class="demo-choice"><button type="button" class="demo-yes">${yes}</button><button type="button" data-shut>Cancel</button></div>`, title);
        document.querySelector('.demo-yes').onclick = () => { shut(); then(); };
    }
    function say(text) {
        document.querySelector('.demo-say')?.remove();
        const el = make(`<div class="demo-say" role="status"><b>Demo</b><span>${esc(text)}</span></div>`);
        document.body.append(el);
        setTimeout(() => el.classList.add('out'), 5600); setTimeout(() => el.remove(), 6000);
    }

    // On the exam page: what a lecturer would say in class, the open quiz's password.
    function hint() {
        const field = page === 'exam/index.html' && document.getElementById('signin-student-no'), old = document.getElementById('demo-quiz');
        const on = field?.offsetParent && !document.querySelector('.demo-back');
        if (!on) { if (old) old.hidden = true; return; }
        if (old) { old.hidden = false; return; }
        const quiz = demo.quiz();
        if (!quiz || quiz.done) return;
        const el = make(`<div id="demo-quiz"><span><b>${esc(quiz.label)}</b> is open now. Sign in as ${esc(quiz.name)}:<br>ID <code>${esc(quiz.student_no)}</code>, password <code>${esc(quiz.password)}</code></span><button type="button">Fill in</button></div>`);
        el.querySelector('button').onclick = () => {
            for (const [id, value] of [['signin-student-no', quiz.student_no], ['signin-student-password', quiz.password]]) { const input = document.getElementById(id); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
            document.querySelector('#student-signin-form [type="submit"]')?.focus();
        };
        document.getElementById('student-signin-form').append(el);
    }

    let picked = 0;
    demo.pick = (input, add, upload) => {
        const name = ['Reading list', 'Solved examples', 'Week plan', 'Photo of the board'][picked++ % 4], kind = name.startsWith('Photo') ? 'image' : 'pdf';
        add(input, [{ name: `${name}.${kind === 'pdf' ? 'pdf' : 'png'}`, mimeType: kind === 'pdf' ? 'application/pdf' : 'image/png', url: `${at('file.html')}?name=${encodeURIComponent(name)}&kind=${kind}` }]);
        say(upload ? 'In Syllabase this uploads to your own Google Drive. The demo added a sample file.' : 'In Syllabase this opens your own Google Drive. The demo picked a sample file.');
    };

    // Someone the demo no longer offers, kept by this browser from before.
    if (demo.me() && !Object.values(demo.PEOPLE).some(p => p.email === demo.me().email)) demo.signOut();
    // ?as=student opens the demo as that person.
    const as = new URLSearchParams(location.search).get('as');
    if (demo.PEOPLE[as]) {
        demo.signIn(as);
        const url = new URL(location.href); url.searchParams.delete('as');
        history.replaceState(history.state, '', url);
    }
    mount().catch(error => {
        console.error('The demo could not load:', error);
        document.body?.replaceChildren(make('<main style="max-width:32rem;margin:15vh auto;padding:24px;font:16px/1.5 system-ui" role="alert"><h1>The demo is unavailable</h1><p>Check your connection and reload the page.</p></main>'));
    });
})();
