// Shared website addressing and public API helpers. No sign-in session is used here.
(function () {
    'use strict';

    // Downloaded website files always load the app from here, wherever the download
    // was made (a lecturer's ?manage, a local dev server or the central one).
    const DOWNLOAD_APP_URL = 'https://syllabase.al/';

    function normalizeWebsite(value, includeWww = true) {
        const raw = String(value || '').trim();
        if (!raw) return null;
        let url;
        try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw); }
        catch { throw new Error('Enter a valid website address.'); }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || url.search || url.hash) {
            throw new Error('Use a website address without a port, query or fragment.');
        }
        const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
        if (hostname.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname)) {
            throw new Error('Enter a public domain or subdomain.');
        }
        const base_path = normalizePath(url.pathname).replace(/\/*$/, '/');
        if (base_path.length > 500 || !/^\/([A-Za-z0-9._~-]+\/)*$/.test(base_path)) {
            throw new Error('Use a directory path with letters, numbers, hyphens or underscores.');
        }
        return { hostname, base_path, include_www: !!includeWww };
    }

    function normalizePath(path) {
        if (/%2f|%5c|\\/i.test(path)) throw new Error('Encoded path separators are not supported.');
        const decoded = decodeURIComponent(path);
        // URL resolves dot segments; the registry stores case-sensitive directory paths.
        const url = new URL('https://path.invalid');
        url.pathname = decoded.replace(/\/+/g, '/');
        return url.pathname;
    }

    const websiteUrl = site => site?.hostname && site?.base_path ? `https://${site.hostname}${site.base_path}` : '';

    // Where a website's courses are managed (its sign-in): ?manage.
    function manageUrl(site) {
        const url = new URL(site.base_path, location.origin);
        url.search = '?manage';
        return url.href;
    }

    function currentDirectory() {
        const path = normalizePath(location.pathname);
        if (path.endsWith('/')) return path;
        if (path.endsWith('/index.html')) return path.slice(0, -'index.html'.length);
        // Some hosts serve directory indexes without redirecting to a trailing slash.
        return path + '/';
    }

    async function rpc(name, params) {
        const config = window.TEACHING_CONFIG;
        const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
            method: 'POST', credentials: 'omit', cache: 'no-store',
            headers: {
                apikey: config.supabaseAnonKey, Authorization: `Bearer ${config.supabaseAnonKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(params), signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error('The teaching service is unavailable.');
        return response.json();
    }

    async function pagedRows(name, params) {
        const result = [];
        for (let offset = 0; ; offset += 1000) {
            const page = await rpc(name, { ...params, p_offset: offset });
            if (!Array.isArray(page)) throw new Error('Invalid course response.');
            result.push(...page);
            if (page.length < 1000) return result;
        }
    }

    const rows = (site, archive, sheet = null) =>
        pagedRows('teaching_site_rows', { p_site_id: site.id, p_archive: archive, p_sheet_name: sheet });
    // The central page lists its owner's assigned courses, like a lecturer website.
    const centralRows = (archive, sheet = null) =>
        pagedRows('teaching_central_rows', { p_archive: archive, p_sheet_name: sheet });

    function routeCourse(site) {
        const path = normalizePath(location.pathname);
        const suffix = path === site.base_path.slice(0, -1) ? '' : path.slice(site.base_path.length);
        if (!suffix || suffix === 'index.html') return '';
        const parts = suffix.split('/').filter(Boolean);
        if (parts.length === 2 && parts[0] === 'course') parts.shift();
        // A malformed nested route must never silently open a different course.
        return parts.length === 1 ? decodeURIComponent(parts[0]) : '\u0000';
    }

    // Accents and capitals are optional when searching: "mucollari" finds "Muçollari".
    const foldText = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

    // A module's name in a link (#CHM_103/lab-1-titration): its title in plain letters, with -2,
    // -3 for a title used again. titles come in the modules' own order, the first one lowest.
    function moduleSlugs(titles) {
        const used = {};
        return titles.map(title => {
            const slug = foldText(title).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'module';
            used[slug] = (used[slug] || 0) + 1;
            return used[slug] > 1 ? `${slug}-${used[slug]}` : slug;
        });
    }

    function loaderScript(fallback = false, lecturerId = '') {
        if (lecturerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lecturerId)) {
            throw new Error('Invalid lecturer ID. Reload Settings and try again.');
        }
        const src = new URL('embed.js', DOWNLOAD_APP_URL).href
            .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        return `<script defer src="${src}"${lecturerId ? ` data-teaching-lecturer="${lecturerId}"` : ''}${fallback ? ' data-teaching-fallback' : ''}></script>`;
    }

    // Generic on purpose: nothing here goes stale when a lecturer's name or icon changes.
    function loaderHtml(lecturerId) {
        if (!lecturerId) throw new Error('Save the lecturer account before downloading its website file.');
        const icon = name => new URL(`favicon/${name}`, DOWNLOAD_APP_URL).href;
        return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#ffffff">
  <title>Syllabase</title>
  <meta name="description" content="Course materials, syllabi and teaching resources.">
  <!-- Syllabase's icon. To show your website's own, put its link here instead. -->
  <link rel="icon" type="image/png" href="${icon('favicon-96x96.png')}" sizes="96x96">
  <link rel="icon" type="image/svg+xml" href="${icon('favicon.svg')}">
  <link rel="apple-touch-icon" sizes="180x180" href="${icon('apple-touch-icon.png')}">
  <!-- Keep the initial background in sync with the course page before it loads. -->
  <style id="teaching-startup-theme">
    html { color-scheme: light; background: var(--teaching-start-light, #fff); color: #333; }
    html[data-theme="dark"] { color-scheme: dark; background: #000; color: #e0e0e0; }
    @media (prefers-color-scheme: dark) {
      html:not([data-theme="light"]) { color-scheme: dark; background: #000; color: #e0e0e0; }
    }
    body { margin: 0; background: inherit; }
  </style>
  <script>
    (function () {
      let theme = 'auto';
      try { theme = localStorage.getItem('theme-preference') || 'auto'; } catch { }
      if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
      const light = new URLSearchParams(location.search).has('manage') ? '#f4f4f4' : '#ffffff';
      document.documentElement.style.setProperty('--teaching-start-light', light);
      const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      document.querySelector('meta[name="theme-color"]').content = dark ? '#000000' : light;
    })();
  </script>
  <!-- To show the cat companion, add data-teaching-cat to the script tag below
       (data-teaching-cat="vector" or "pixel" picks which cat); for the holidays (Christmas:
       snow and lights, 1 December to 5 January), add data-teaching-holiday. -->
  ${loaderScript(false, lecturerId)}
</head>
<body>
  <noscript>Please enable JavaScript to view content.</noscript>
</body>
</html>
`;
    }

    // Lecturer order, used everywhere lecturers are listed: by title, then A–Z by name.
    // Titles count only at the start of a name or after a comma ("Jane Doe, PhD"), so a
    // surname such as "Ma" is not mistaken for one. Untitled names come after titled ones.
    const TITLE_WORDS = new Set(['prof', 'professor', 'assoc', 'associate', 'asst', 'assist', 'assistant',
        'dr', 'phd', 'mr', 'mrs', 'ms', 'msc', 'ma', 'pm', 'ba', 'bsc', 'acad']);
    function splitLecturerName(name) {
        const [main, ...after] = String(name || '').split(',');
        const words = main.trim().split(/\s+/).filter(Boolean);
        const key = word => word.toLowerCase().replace(/\./g, '');
        const titles = [];
        while (words.length > 1 && TITLE_WORDS.has(key(words[0]))) titles.push(key(words.shift()));
        for (const part of after) {
            const tokens = part.trim().split(/\s+/).map(key).filter(Boolean);
            if (tokens.length && tokens.every(t => TITLE_WORDS.has(t))) titles.push(...tokens);
        }
        return { titles, name: words.join(' ') };
    }
    function lecturerTitleRank(name) {
        const titles = new Set(splitLecturerName(name).titles);
        if (titles.has('assoc') || titles.has('associate')) return 2;              // Assoc. Prof. (Dr.)
        if (titles.has('asst') || titles.has('assist') || titles.has('assistant')) return 2.5;
        if (titles.has('prof') || titles.has('professor')) return 1;              // Prof. (Dr.)
        if (titles.has('dr') || titles.has('phd')) return 3;                      // Dr. / PhD
        if (['mr', 'mrs', 'ms', 'msc', 'ma', 'pm'].some(t => titles.has(t))) return 4;
        if (titles.has('ba') || titles.has('bsc')) return 5;
        return 6;
    }
    function compareLecturers(a, b) {
        return lecturerTitleRank(a) - lecturerTitleRank(b) ||
            splitLecturerName(a).name.localeCompare(splitLecturerName(b).name, undefined, { sensitivity: 'base' }) ||
            String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });
    }

    // Their saved website, or /<email handle>/ on this site if it holds their own file.
    async function lecturerPage(person) {
        if (person.website) return person.website;
        if (!/^[A-Za-z0-9][A-Za-z0-9._~-]*$/.test(person.slug || '')) return null;
        const url = new URL(person.slug + '/', window.TEACHING_CONFIG.appBaseUrl);
        try {
            const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
            if (response.ok && (await response.text()).includes(`data-teaching-lecturer="${person.id}"`)) return url.href;
        } catch { }
        return null;
    }

    // Loaded once per page; a failed load is retried on the next call.
    let directoryLoad = null;
    function directory(refresh = false) {
        if (refresh || !directoryLoad) {
            directoryLoad = (async () => {
                const data = await rpc('teaching_directory', {});
                const lecturers = await Promise.all((data?.lecturers || []).map(async person => ({ ...person, url: await lecturerPage(person) })));
                return { lecturers, courses: data?.courses || [], programmes: data?.programmes ? sortProgrammes(data.programmes) : null };
            })();
            directoryLoad.catch(() => { directoryLoad = null; });
        }
        return directoryLoad;
    }

    // ── Study programmes ──
    // [{ id, code, name, archived }], A–Z by code; null while the database has no
    // programmes table (supabase/teaching/programmes.sql), so every programme control
    // stays hidden. A course lists its programme ids in its 'programmes' metadata: "5,12".
    function compareProgrammes(a, b) {
        return String(a.code).localeCompare(String(b.code), undefined, { numeric: true, sensitivity: 'base' }) ||
            String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
    }
    function sortProgrammes(list) {
        return (Array.isArray(list) ? list : []).filter(p => p && Number.isInteger(Number(p.id)) && p.code)
            .map(p => ({ id: Number(p.id), code: String(p.code), name: String(p.name || ''), archived: !!p.archived }))
            .sort(compareProgrammes);
    }
    let programmesLoad = null;
    function programmes(refresh = false) {
        if (refresh || !programmesLoad) {
            programmesLoad = rpc('teaching_programmes', {}).then(sortProgrammes, () => {
                programmesLoad = null;
                return null;
            });
        }
        return programmesLoad;
    }
    const programmeIds = value => [...new Set(String(value || '').split(',')
        .map(part => Number(part.trim())).filter(id => Number.isInteger(id) && id > 0))];
    // A course's programmes that still exist, A–Z.
    const courseProgrammes = (value, list) => programmeIds(value)
        .map(id => list.find(p => p.id === id)).filter(Boolean).sort(compareProgrammes);
    const programmeLabel = p => p.name ? `${p.code} ${p.name}` : p.code;

    // Items under their programmes, A–Z by code, then those with none ("Other courses",
    // programme null). Each keeps the order it came in; a course in two programmes shows
    // under both. null when they span fewer than two programmes, so someone teaching in
    // one programme sees no headings (as in Stando); `minimum` lowers that to one.
    function groupByProgramme(items, valueOf, list, minimum = 2) {
        const groups = new Map();
        const add = (programme, item) => {
            const key = programme ? programme.id : 0;
            if (!groups.has(key)) groups.set(key, { programme, items: [] });
            groups.get(key).items.push(item);
        };
        for (const item of items) {
            const found = courseProgrammes(valueOf(item), list);
            if (found.length) found.forEach(programme => add(programme, item)); else add(null, item);
        }
        if ([...groups.keys()].filter(Boolean).length < minimum) return null;
        return [...groups.values()].sort((a, b) => !a.programme ? 1 : !b.programme ? -1 : compareProgrammes(a.programme, b.programme));
    }

    const sitePage = site => new URL(site.base_path, location.origin).href;
    const courseLink = (page, sheetName, archive) =>
        page + (archive ? '?archive' : '') + '#' + encodeURIComponent(sheetName);

    window.TeachingSites = {
        compareLecturers, normalizeWebsite, normalizePath, websiteUrl, manageUrl, sitePage, courseLink, directory, currentDirectory, rpc, rows,
        centralRows, routeCourse, loaderHtml, loaderScript, foldText, moduleSlugs,
        programmes, compareProgrammes, programmeIds, courseProgrammes, programmeLabel, groupByProgramme
    };
})();
