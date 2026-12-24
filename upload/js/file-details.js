// What is recorded with an upload besides the file itself: what the file says about itself, and
// the computer or phone it is sent from. The lecturer sees both beside the file (Uploads, then
// Information, in the course editor: js/course-uploads.js names each detail).
//
//   UploadDetails.file(file)  → { name, size, type, modified, author, last_by, created, saved,
//     program, … }, read in the browser from the parts of the file that hold them: Office and
//     OpenDocument files, old Office files and Revit models, PDFs, photos, RTF, AutoCAD drawings,
//     and what is in a ZIP. Nothing it can't read stops the upload: such details are left out.
//     A photo's location is never read, on purpose.
//   UploadDetails.device()    → { id, platform, model, ua, screenRes, … }, as exams record it
//     (exam/js/taking.js, getFingerprintData).
//
// Plain script: UploadDetails is a window global.
(function () {
  'use strict';

  const MB = 1048576;
  const utf8 = new TextDecoder(), wide = new TextDecoder('utf-16le');
  // A character for each byte, one to one: TextDecoder's "latin1" is windows-1252, which is not.
  const latin = { decode(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return s; } };
  const extOf = name => (/\.([a-z0-9]{1,10})$/i.exec(name || '')?.[1] || '').toLowerCase();
  const bytesOf = async (blob, from = 0, to = blob.size) => new Uint8Array(await blob.slice(Math.max(0, from), Math.min(blob.size, to)).arrayBuffer());
  const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // An instant as text: ISO, or as it was written when it is no date.
  const iso = value => { const d = value instanceof Date ? value : new Date(value || NaN); return isNaN(d) || d.getFullYear() < 1981 || d.getFullYear() > 2100 ? null : d.toISOString(); };

  // Unpacks a deflated piece, up to `most` bytes of it.
  async function inflate(bytes, format, most = 4 * MB) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const parts = [];
    let size = 0;
    try {
      while (size < most) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        size += value.length;
      }
    } catch (error) { if (!size) throw error; } // cut short or damaged further on: what came is kept
    reader.cancel().catch(() => { });
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }

  // ── ZIP, which Office and OpenDocument files are too ──
  async function zipEntries(blob) {
    const tailAt = Math.max(0, blob.size - 65557), tail = viewOf(await bytesOf(blob, tailAt));
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) return [];
    const size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
    if (size > 8 * MB || at + size > blob.size) return [];
    const bytes = await bytesOf(blob, at, at + size), dir = viewOf(bytes), entries = [];
    for (let p = 0; p + 46 <= bytes.length && dir.getUint32(p, true) === 0x02014b50;) {
      const n = dir.getUint16(p + 28, true);
      entries.push({ name: utf8.decode(bytes.subarray(p + 46, p + 46 + n)), locked: !!(dir.getUint16(p + 8, true) & 1), method: dir.getUint16(p + 10, true),
        packed: dir.getUint32(p + 20, true), size: dir.getUint32(p + 24, true), at: dir.getUint32(p + 42, true) });
      p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    }
    return entries;
  }
  async function zipRead(blob, entry, most = 4 * MB) {
    if (!entry || entry.locked || entry.packed > most) return null;
    const head = viewOf(await bytesOf(blob, entry.at, entry.at + 30));
    const at = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true), bytes = await bytesOf(blob, at, at + entry.packed);
    return entry.method === 0 ? bytes : entry.method === 8 ? inflate(bytes, 'deflate-raw', most) : null;
  }
  async function zipXml(blob, entries, name) {
    const bytes = await zipRead(blob, entries.find(e => e.name.toLowerCase() === name));
    return bytes && new DOMParser().parseFromString(utf8.decode(bytes), 'application/xml');
  }
  // The text of the first element with this name, whatever its namespace.
  const tag = (xml, name) => xml?.getElementsByTagNameNS('*', name)[0]?.textContent.trim() || null;

  async function office(blob, entries) {
    const core = await zipXml(blob, entries, 'docprops/core.xml'), app = await zipXml(blob, entries, 'docprops/app.xml');
    if (!core && !app) return {};
    const version = tag(app, 'AppVersion'), sheets = entries.filter(e => /^xl\/worksheets\/[^/]+\.xml$/i.test(e.name)).length;
    return {
      author: tag(core, 'creator'), last_by: tag(core, 'lastModifiedBy'), created: iso(tag(core, 'created')), saved: iso(tag(core, 'modified')), printed: iso(tag(core, 'lastPrinted')),
      title: tag(core, 'title'), subject: tag(core, 'subject'), keywords: tag(core, 'keywords'), revision: tag(core, 'revision'),
      company: tag(app, 'Company'), manager: tag(app, 'Manager'), template: tag(app, 'Template'), program: [tag(app, 'Application'), version].filter(Boolean).join(' '),
      minutes: tag(app, 'TotalTime'), pages: tag(app, 'Pages'), slides: tag(app, 'Slides'), sheets: sheets || null, words: tag(app, 'Words'), characters: tag(app, 'Characters'),
    };
  }

  async function openDocument(blob, entries) {
    const xml = await zipXml(blob, entries, 'meta.xml');
    if (!xml) return {};
    const stats = xml.getElementsByTagNameNS('*', 'document-statistic')[0], stat = name => [...(stats?.attributes || [])].find(a => a.localName === name)?.value || null;
    const spent = /^PT?(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(tag(xml, 'editing-duration') || '');
    return {
      author: tag(xml, 'initial-creator') || tag(xml, 'creator'), last_by: tag(xml, 'creator'), created: iso(tag(xml, 'creation-date')), saved: iso(tag(xml, 'date')), printed: iso(tag(xml, 'print-date')),
      title: tag(xml, 'title'), subject: tag(xml, 'subject'), program: tag(xml, 'generator'), revision: tag(xml, 'editing-cycles'),
      minutes: spent ? (Number(spent[1]) || 0) * 1440 + (Number(spent[2]) || 0) * 60 + (Number(spent[3]) || 0) : null,
      pages: stat('page-count'), sheets: stat('table-count') && xml.documentElement.textContent && entries.some(e => /spreadsheet/.test(e.name)) ? stat('table-count') : null,
      words: stat('word-count'), characters: stat('character-count'),
    };
  }

  // What is in a ZIP: the names, and who made the documents among them.
  async function zipList(blob, entries, deep) {
    const inside = entries.filter(e => !e.name.endsWith('/') && !/(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/i.test(e.name));
    const lines = [];
    let read = 0, found = {};
    for (const e of inside.slice(0, 200)) {
      let more = '';
      if (deep && read < 8 && e.size < 12 * MB && /\.(docx|xlsx|pptx|pdf|doc|xls|ppt|odt|ods|odp)$/i.test(e.name)) {
        read++;
        const bytes = await zipRead(blob, e, 12 * MB).catch(() => null);
        const own = bytes ? await inspect(new Blob([bytes]), e.name, false).catch(() => ({})) : {};
        more = [own.author && `made by ${own.author}`, own.last_by && own.last_by !== own.author && `last saved by ${own.last_by}`].filter(Boolean).join(', ');
        // The first document's makers stand for the ZIP's.
        if (!found.author && !found.last_by) found = { author: own.author, last_by: own.last_by, program: own.program };
      }
      lines.push([e.name, e.size >= MB ? `${(e.size / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(e.size / 1024))} KB`, more].filter(Boolean).join(', '));
    }
    return { ...found, contents: lines, contents_count: inside.length, locked: entries.some(e => e.locked) ? 'With a password' : null };
  }

  // ── Old Office files (.doc, .xls, .ppt) and Revit models: files within a file ──
  async function compound(blob) {
    const head = viewOf(await bytesOf(blob, 0, 512));
    if (head.getUint32(0) !== 0xD0CF11E0) return null;
    const big = 1 << head.getUint16(30, true), small = 1 << head.getUint16(32, true), cutoff = head.getUint32(56, true);
    const sector = n => bytesOf(blob, (n + 1) * big, (n + 2) * big);
    const fatSectors = [];
    for (let i = 0; i < 109; i++) { const n = head.getUint32(76 + i * 4, true); if (n < 0xFFFFFFFA) fatSectors.push(n); }
    for (let n = head.getUint32(68, true), k = 0; n < 0xFFFFFFFA && k < 64; k++) { // a large file's list of them goes on
      const more = viewOf(await sector(n));
      for (let i = 0; i < big / 4 - 1; i++) { const m = more.getUint32(i * 4, true); if (m < 0xFFFFFFFA) fatSectors.push(m); }
      n = more.getUint32(big - 4, true);
    }
    const tables = new Map();
    const next = async (n, list) => {
      const index = Math.floor(n / (big / 4));
      if (list[index] == null) return 0xFFFFFFFE;
      if (!tables.has(list[index])) tables.set(list[index], viewOf(await sector(list[index])));
      return tables.get(list[index]).getUint32((n % (big / 4)) * 4, true);
    };
    const chain = async (n, most) => { const out = []; while (n < 0xFFFFFFFA && out.length < most) { out.push(n); n = await next(n, fatSectors); } return out; };
    const readAll = async (list, size) => { const parts = []; for (const n of list) parts.push(await sector(n)); return new Uint8Array(await new Blob(parts).arrayBuffer()).subarray(0, size); };
    const dir = await readAll(await chain(head.getUint32(48, true), 256), Infinity), entries = new Map();
    for (let p = 0; p + 128 <= dir.length; p += 128) {
      const v = viewOf(dir.subarray(p, p + 128)), n = v.getUint16(64, true);
      if (n > 1) entries.set(wide.decode(dir.subarray(p, p + n - 2)), { type: dir[p + 66], start: v.getUint32(116, true), size: v.getUint32(120, true) });
    }
    const root = [...entries.values()].find(e => e.type === 5);
    const miniTable = await chain(head.getUint32(60, true), 256);
    return {
      names: [...entries.keys()],
      async read(name, most = 256 * 1024) {
        const e = entries.get(name);
        if (!e || e.type !== 2) return null;
        const size = Math.min(e.size, most);
        if (e.size >= cutoff) return readAll(await chain(e.start, Math.ceil(size / big)), size);
        const holder = await chain(root.start, 4096), out = new Uint8Array(size);
        for (let n = e.start, at = 0; at < size && n < 0xFFFFFFFA; at += small) {
          const where = n * small, piece = await bytesOf(blob, (holder[Math.floor(where / big)] + 1) * big + where % big, (holder[Math.floor(where / big)] + 1) * big + where % big + small);
          out.set(piece.subarray(0, size - at), at);
          n = await next(n, miniTable);
        }
        return out;
      },
    };
  }
  // The properties in "\5SummaryInformation": number → text, number or date.
  function propertySet(bytes) {
    const out = {};
    if (!bytes || bytes.length < 48) return out;
    const v = viewOf(bytes), at = v.getUint32(44, true), count = Math.min(200, v.getUint32(at + 4, true));
    const offsets = Array.from({ length: count }, (_, i) => [v.getUint32(at + 8 + i * 8, true), at + v.getUint32(at + 12 + i * 8, true)]);
    const page = offsets.find(([id]) => id === 1), code = page ? v.getUint16(page[1] + 4, true) : 1252;
    let decoder;
    try { decoder = new TextDecoder(code === 65001 ? 'utf-8' : `windows-${code}`); } catch { decoder = new TextDecoder('windows-1252'); }
    for (const [id, p] of offsets) {
      try {
        const type = v.getUint32(p, true), n = v.getUint32(p + 4, true);
        if (type === 30) out[id] = (code === 1200 ? wide : decoder).decode(bytes.subarray(p + 8, p + 8 + n)).replace(/\0[\s\S]*$/, '');
        else if (type === 31) out[id] = wide.decode(bytes.subarray(p + 8, p + 8 + n * 2)).replace(/\0[\s\S]*$/, '');
        else if (type === 3) out[id] = v.getInt32(p + 4, true);
        else if (type === 64) out[id] = (v.getUint32(p + 8, true) * 4294967296 + n) / 10000; // milliseconds: since 1601, or how long
      } catch { }
    }
    return out;
  }
  const since1601 = ms => (ms ? iso(new Date(ms - 11644473600000)) : null);
  async function oldOffice(blob) {
    const file = await compound(blob);
    if (!file) return {};
    // Revit: who saved it, where and with which version, as text in "BasicFileInfo".
    if (file.names.includes('BasicFileInfo')) {
      const bytes = await file.read('BasicFileInfo'), all = [0, 1].map(from => wide.decode(bytes.subarray(from)).replace(/\0/g, '')).find(t => /Username:|Format:/i.test(t)) || '';
      const line = name => new RegExp(`${name}:\\s*([^\\r\\n]*)`, 'i').exec(all)?.[1].trim() || null;
      const format = line('Format') || /\b(20[12]\d)\b/.exec(all)?.[1];
      return { last_by: line('Username'), program: format ? `Revit ${format}` : 'Revit', saved_as: line('Last Save Path'), revision: line('Unique Document Increments') };
    }
    const s = propertySet(await file.read('\u0005SummaryInformation')), d = propertySet(await file.read('\u0005DocumentSummaryInformation'));
    return {
      title: s[2], subject: s[3], author: s[4], keywords: s[5], template: s[7], last_by: s[8], revision: s[9], minutes: s[10] ? Math.round(s[10] / 60000) : null,
      printed: since1601(s[11]), created: since1601(s[12]), saved: since1601(s[13]), pages: s[14], words: s[15], characters: s[16], program: s[18], manager: d[14], company: d[15],
    };
  }

  // ── PDF ──
  // A string of a PDF: (…) with its escapes, or <hex>; UTF-16 or UTF-8 when it starts so.
  function pdfString(text, at) {
    let raw = '';
    if (text[at] === '<') raw = text.slice(at + 1, text.indexOf('>', at)).replace(/[^0-9a-f]/gi, '').replace(/../g, h => String.fromCharCode(parseInt(h, 16)));
    else if (text[at] === '(') {
      const plain = { n: '\n', r: '\r', t: '\t', b: '', f: '' };
      for (let i = at + 1, open = 1; i < text.length && i < at + 4000; i++) {
        let c = text[i];
        if (c === '\\') {
          const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4))?.[0];
          if (octal) { raw += String.fromCharCode(parseInt(octal, 8)); i += octal.length; } else { c = text[++i]; raw += plain[c] ?? c; }
          continue;
        }
        if (c === '(') open++;
        if (c === ')' && !--open) break;
        raw += c;
      }
    } else return null;
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return wide.decode(bytes.subarray(2));
    return bytes[0] === 0xEF && bytes[1] === 0xBB ? utf8.decode(bytes) : raw;
  }
  function pdfDate(text) {
    const m = /^D?:?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?\s*(Z|[+-]\d\d'?(?:\d\d)?)?/.exec(String(text || '').trim());
    if (!m) return null;
    const zone = !m[7] || m[7] === 'Z' ? 'Z' : `${m[7].slice(0, 3)}:${m[7].replace(/\D/g, '').slice(2, 4) || '00'}`;
    return iso(`${m[1]}-${m[2] || '01'}-${m[3] || '01'}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}${zone}`);
  }
  async function pdf(blob) {
    // All of it when it is not large; else its two ends, where the details are.
    const bytes = blob.size <= 24 * MB ? await bytesOf(blob) : new Uint8Array(await new Blob([blob.slice(0, 4 * MB), blob.slice(-4 * MB)]).arrayBuffer());
    const text = latin.decode(bytes);
    const out = { format: /^\s*%PDF-(\d\.\d)/.exec(text.slice(0, 1100)) ? `PDF ${/%PDF-(\d\.\d)/.exec(text)[1]}` : null };
    const locked = /\/Encrypt\s+\d+\s+\d+\s+R/.test(text) || /\/Encrypt\s*<</.test(text), packed = new Map();
    // An object by its number, as last saved: written out, or packed with others (below).
    const written = id => {
      const head = `${id} 0 obj`;
      for (let at = text.lastIndexOf(head); at >= 0; at = at ? text.lastIndexOf(head, at - 1) : -1) {
        if (!at || !/\d/.test(text[at - 1])) return text.slice(at + head.length, at + 12000).split('endobj')[0];
      }
      return '';
    };
    const object = id => (id ? written(id) || packed.get(Number(id)) || '' : '');
    const link = (name, source) => [...source.matchAll(new RegExp(`/${name}\\s+(\\d+)\\s+\\d+\\s+R`, 'g'))].at(-1)?.[1];
    // The document's own count of its pages: its root, the top of its page tree, that one's Count.
    const pageCount = () => Number(/\/Count\s+(\d+)/.exec(object(link('Pages', object(link('Root', text)))))?.[1]) || null;
    // Packed among other objects (PDF 1.5 on): unpacks those lists, for the details and the page count.
    if (!locked && (!object(link('Info', text)) || !pageCount())) {
      for (let at = text.indexOf('/ObjStm'), n = 0, size = 0; at >= 0 && n < 300 && size < 6 * MB; at = text.indexOf('/ObjStm', at + 7), n++) {
        const dict = text.lastIndexOf(' obj', at), stream = text.indexOf('stream', at), from = stream + 6 + /^\r?\n?/.exec(text.slice(stream + 6, stream + 8))[0].length, to = text.indexOf('endstream', from);
        if (stream < 0 || stream - at > 800 || to < 0) continue;
        try {
          const list = latin.decode(await inflate(bytes.subarray(from, to), 'deflate')), first = Number(/\/First\s+(\d+)/.exec(text.slice(dict, stream))?.[1]) || 0;
          const ids = list.slice(0, first).trim().split(/\s+/).map(Number);
          for (let i = 0; i + 1 < ids.length; i += 2) packed.set(ids[i], list.slice(first + ids[i + 1], ids[i + 3] != null ? first + ids[i + 3] : undefined));
          size += list.length;
        } catch { }
      }
    }
    const info = locked ? '' : object(link('Info', text));
    const entry = name => {
      const m = new RegExp(`/${name}\\s*(?:(\\d+)\\s+0\\s+R|(?=[(<]))`).exec(info);
      if (!m) return null;
      // Written there, or in an object of its own.
      const place = m[1] ? object(m[1]) : info, at = m[1] ? 0 : m.index + m[0].length;
      return pdfString(place, at + /^\s*/.exec(place.slice(at, at + 20))[0].length)?.replace(/\0/g, '').trim() || null;
    };
    // The same in the PDF's XMP description, for what the first left out.
    const from = text.lastIndexOf('<x:xmpmeta'), xmp = from >= 0 ? utf8.decode(Uint8Array.from(text.slice(from, from + 200000).split('</x:xmpmeta>')[0], c => c.charCodeAt(0) & 255)) : '';
    const meta = (...names) => { for (const n of names) { const m = new RegExp(`<${n}[^>]*>\\s*(?:<rdf:(?:Seq|Alt|Bag)>\\s*<rdf:li[^>]*>)?([^<]+)<`).exec(xmp) || new RegExp(`\\b${n}="([^"]+)"`).exec(xmp); if (m) return m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim(); } return null; };
    // Without a readable root, its pages one by one; not in a locked file with packed objects, whose pages stay hidden.
    const pages = pageCount() || (locked && text.includes('/ObjStm') ? null : (text + [...packed.values()].join(' ')).match(/\/Type\s*\/Page\b(?!s)/g)?.length) || null;
    return { ...out, author: entry('Author') || meta('dc:creator'), title: entry('Title') || meta('dc:title'), subject: entry('Subject'), keywords: entry('Keywords') || meta('pdf:Keywords'),
      program: entry('Creator') || meta('xmp:CreatorTool'), producer: entry('Producer') || meta('pdf:Producer'), company: entry('Company'),
      created: pdfDate(entry('CreationDate')) || iso(meta('xmp:CreateDate')), saved: pdfDate(entry('ModDate')) || iso(meta('xmp:ModifyDate')),
      pages, document_id: meta('xmpMM:DocumentID'), locked: locked ? 'With a password or restrictions' : null };
  }

  // ── Photos and pictures ──
  // EXIF: who made it, with what, when. Its location (GPS) is passed over on purpose.
  function exif(bytes) {
    const v = viewOf(bytes), little = v.getUint16(0) === 0x4949, u16 = p => v.getUint16(p, little), u32 = p => v.getUint32(p, little), out = {};
    const names = { 0x010F: 'make', 0x0110: 'model', 0x0131: 'software', 0x0132: 'changed', 0x013B: 'artist', 0x8298: 'rights', 0x9003: 'taken', 0x8769: 'more', 0xA434: 'lens' };
    const read = p => {
      if (!p || p + 2 > bytes.length) return;
      for (let i = 0, n = Math.min(200, u16(p)); i < n; i++) {
        const at = p + 2 + i * 12;
        if (at + 12 > bytes.length) return;
        const name = names[u16(at)], count = u32(at + 4);
        if (name === 'more') read(u32(at + 8));
        else if (name && u16(at + 2) === 2) { const from = count > 4 ? u32(at + 8) : at + 8; out[name] = utf8.decode(bytes.subarray(from, from + Math.min(count, 300))).replace(/\0[\s\S]*$/, '').trim(); }
      }
    };
    read(u32(4));
    // The camera's own clock, without a time zone.
    const time = text => { const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text || ''); return m && m[1] > '1980' ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null; };
    const camera = out.model && out.make && !out.model.toLowerCase().startsWith(out.make.toLowerCase().split(' ')[0]) ? `${out.make} ${out.model}` : out.model || out.make;
    return { camera, lens: out.lens, taken: time(out.taken), saved: out.changed !== out.taken ? time(out.changed) : null, program: out.software, author: out.artist, rights: out.rights };
  }
  async function image(blob) {
    const bytes = await bytesOf(blob, 0, 2 * MB), v = viewOf(bytes), size = (w, h) => (w && h ? `${w} × ${h}` : null);
    if (v.getUint16(0) === 0xFFD8) { // JPEG
      let out = {};
      for (let p = 2; p + 9 < bytes.length && bytes[p] === 0xFF;) {
        const mark = bytes[p + 1], n = v.getUint16(p + 2);
        if (mark === 0xE1 && latin.decode(bytes.subarray(p + 4, p + 10)) === 'Exif\0\0') { try { out = { ...exif(bytes.slice(p + 10, p + 2 + n)), ...out }; } catch { } }
        if (mark >= 0xC0 && mark <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(mark)) return { ...out, pixels: size(v.getUint16(p + 7), v.getUint16(p + 5)) };
        if (mark === 0xDA) break;
        p += 2 + n;
      }
      return out;
    }
    if (v.getUint32(0) === 0x89504E47) { // PNG
      const out = { pixels: size(v.getUint32(16), v.getUint32(20)) }, keys = { software: 'program', author: 'author', title: 'title', 'creation time': 'created', description: 'subject' };
      for (let p = 8; p + 12 < bytes.length;) {
        const n = v.getUint32(p), type = latin.decode(bytes.subarray(p + 4, p + 8)), data = bytes.subarray(p + 8, p + 8 + n);
        if (type === 'eXIf') { try { Object.assign(out, exif(data.slice())); } catch { } }
        if (type === 'tEXt' || type === 'iTXt') {
          const cut = data.indexOf(0), key = keys[latin.decode(data.subarray(0, cut)).toLowerCase()];
          const value = key && utf8.decode(type === 'tEXt' ? data.subarray(cut + 1) : data.subarray(cut + 5)).replace(/\0/g, ' ').trim();
          if (key) out[key] = key === 'created' ? iso(value) : value;
        }
        p += 12 + n;
      }
      return out;
    }
    if (latin.decode(bytes.subarray(0, 4)) === 'GIF8') return { pixels: size(v.getUint16(6, true), v.getUint16(8, true)) };
    // HEIC, WebP and others: their EXIF where it lies, and the largest picture size a HEIC names.
    const text = latin.decode(bytes), out = {}, at = /^(?=II\*\0|MM\0\*)|(?:Exif\0\0|EXIF[\s\S]{4})(?=II\*\0|MM\0\*)/.exec(text);
    if (at) { try { Object.assign(out, exif(bytes.slice(at.index + at[0].length))); } catch { } }
    const sizes = [...text.matchAll(/ispe\0{4}/g)].map(m => [v.getUint32(m.index + 8), v.getUint32(m.index + 12)]).sort((a, b) => b[0] * b[1] - a[0] * a[1]);
    if (sizes.length) out.pixels = size(...sizes[0]);
    return out;
  }

  // ── RTF and AutoCAD ──
  async function rtf(blob) {
    const text = latin.decode(await bytesOf(blob, 0, 200000)), info = /\{\\info([\s\S]{0,20000})/.exec(text)?.[1] || '';
    const part = name => new RegExp(`\\{(?:\\\\\\*)?\\\\${name} ([^{}]*)\\}`).exec(info)?.[1].replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u(-?\d+)\s?\??/g, (_, n) => String.fromCharCode((Number(n) + 65536) % 65536)).trim() || null;
    const time = name => { const m = new RegExp(`\\{\\\\${name}\\\\yr(\\d+)\\\\mo(\\d+)\\\\dy(\\d+)(?:\\\\hr(\\d+))?(?:\\\\min(\\d+))?`).exec(info); return m ? iso(new Date(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0)) : null; };
    const number = name => new RegExp(`\\\\${name}(\\d+)`).exec(info)?.[1] || null;
    return { author: part('author'), last_by: part('operator'), title: part('title'), company: part('company'), created: time('creatim'), saved: time('revtim'), minutes: number('edmins'), pages: number('nofpages'), words: number('nofwords'), revision: number('version') };
  }
  const ACAD = { AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };
  async function drawing(blob, ext) {
    const head = latin.decode(await bytesOf(blob, 0, ext === 'dwg' ? 6 : 60000));
    if (ext === 'dwg') return /^AC10\d\d$/.test(head) ? { format: `AutoCAD ${ACAD[head] || ''} drawing (${head})`.replace('  ', ' ') } : {};
    const value = name => new RegExp(`\\$${name}\\s+\\d+\\s*\\r?\\n([^\\r\\n]*)`).exec(head)?.[1].trim() || null;
    // Days since 4713 BC: by universal time in newer drawings, else by the computer's own clock.
    const julian = (name, local) => { const d = Number(value(name)), ms = (d - 2440587.5) * 864e5; return d > 2400000 ? iso(new Date(ms + (local ? new Date(ms).getTimezoneOffset() * 60000 : 0))) : null; };
    const version = value('ACADVER');
    return { format: version ? `AutoCAD ${ACAD[version] || version} DXF` : 'DXF', last_by: value('LASTSAVEDBY'), created: julian('TDUCREATE') || julian('TDCREATE', true), saved: julian('TDUUPDATE') || julian('TDUPDATE', true),
      minutes: Number(value('TDINDWG')) ? Math.round(Number(value('TDINDWG')) * 1440) : null, drawing_id: value('FINGERPRINTGUID') };
  }

  // What kind of file it is, by its first bytes (a name can say anything), then its details.
  async function inspect(blob, name, deep = true) {
    const ext = extOf(name), head = await bytesOf(blob, 0, 12), start = latin.decode(head);
    if (start.startsWith('PK')) {
      const entries = await zipEntries(blob);
      if (entries.some(e => /^docprops\//i.test(e.name))) return office(blob, entries);
      if (entries.some(e => e.name === 'meta.xml') && entries.some(e => e.name === 'mimetype')) return openDocument(blob, entries);
      return zipList(blob, entries, deep);
    }
    if (head[0] === 0xD0 && head[1] === 0xCF) return oldOffice(blob);
    if (latin.decode(await bytesOf(blob, 0, 1024)).includes('%PDF-')) return pdf(blob);
    if (start.startsWith('{\\rtf')) return rtf(blob);
    if (/^AC10\d\d/.test(start)) return drawing(blob, 'dwg');
    if (ext === 'dxf') return drawing(blob, 'dxf');
    if (start.startsWith('\xFF\xD8') || start.startsWith('\x89PNG') || start.startsWith('GIF8') || /^(RIFF|II\*|MM\0)/.test(start) || start.slice(4, 8) === 'ftyp') return image(blob);
    return {};
  }

  // Short, and without the characters a database refuses.
  function tidy(details) {
    const out = {};
    for (const [key, value] of Object.entries(details)) {
      if (value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) continue;
      out[key] = Array.isArray(value) ? value.map(v => clean(v, 300)) : typeof value === 'string' ? clean(value, 500) : value;
    }
    return out;
  }
  const clean = (text, most) => String(text).replace(/[\u0000-\u001f\u007f\uFFFD]+/g, ' ').trim().slice(0, most);

  async function file(f, ms = 6000) {
    const own = { name: f.name, size: f.size, type: f.type, modified: iso(new Date(f.lastModified || NaN)) };
    const late = new Promise(resolve => setTimeout(resolve, ms, {})); // never holds the upload up
    const inside = await Promise.race([inspect(f, f.name).catch(() => ({})), late]);
    return tidy({ ...own, ...inside, ...own });
  }

  // ── The computer or phone ──
  const ID_KEY = 'uploadDeviceId';
  // This browser: a random id, so two students' files sent from it can be told.
  function deviceId() {
    let id = '';
    try { id = localStorage.getItem(ID_KEY) || ''; } catch { }
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try { localStorage.setItem(ID_KEY, id); } catch { }
    }
    return id;
  }
  function graphics() {
    try {
      const gl = document.createElement('canvas').getContext('webgl'), named = gl?.getExtension('WEBGL_debug_renderer_info');
      if (!gl) return {};
      return { webglVendor: gl.getParameter(named ? named.UNMASKED_VENDOR_WEBGL : gl.VENDOR), webglRenderer: gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER) };
    } catch { return {}; }
  }
  // "Windows 11", "iOS 18.1", "Android 15": more than the browser's usual line says, where it tells.
  function systemOf(hints) {
    const ua = navigator.userAgent, major = Number(String(hints.platformVersion || '').split('.')[0]);
    if (hints.platform === 'Windows' && hints.platformVersion) return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows 8 or older';
    if (hints.platform && hints.platformVersion) return `${hints.platform} ${hints.platformVersion.replace(/(\.0)+$/, '')}`;
    const apple = /(iPhone|iPad|CPU) OS (\d+(?:_\d+)*)/.exec(ua);
    if (/iPhone|iPad|iPod/.test(ua) && apple) return `${/iPad/.test(ua) ? 'iPadOS' : 'iOS'} ${apple[2].replace(/_/g, '.')}`;
    if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'iPadOS';
    return '';
  }
  async function device() {
    const nav = navigator, hints = {};
    try {
      Object.assign(hints, await Promise.race([nav.userAgentData?.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'bitness', 'fullVersionList']) ?? {}, new Promise(resolve => setTimeout(resolve, 800, {}))]));
    } catch { }
    let timezone = '';
    try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { }
    return tidy({
      id: deviceId(), platform: systemOf(hints), model: hints.model || '', processor: [hints.architecture, hints.bitness && `${hints.bitness}-bit`].filter(Boolean).join(', '),
      ua: nav.userAgent, uaPlatform: nav.userAgentData?.platform || '', uaMobile: nav.userAgentData?.mobile ?? null,
      uaBrands: (hints.fullVersionList || nav.userAgentData?.brands || []).map(b => `${b.brand} ${b.version}`).join(', '), vendor: nav.vendor,
      lang: nav.language, languages: (nav.languages || []).join(', '), timezone, timezoneOffset: new Date().getTimezoneOffset(), clock: new Date().toString().slice(0, 33),
      cores: nav.hardwareConcurrency || null, memory: nav.deviceMemory || null, maxTouchPoints: nav.maxTouchPoints || 0, platformName: nav.platform,
      screenRes: `${screen.width}x${screen.height}x${screen.colorDepth}`, availScreenRes: `${screen.availWidth}x${screen.availHeight}`, windowInnerSize: `${innerWidth}x${innerHeight}`, pixelRatio: devicePixelRatio || 1,
      connection: nav.connection ? [nav.connection.type, nav.connection.effectiveType].filter(Boolean).join(', ') : '', ...graphics(),
    });
  }

  window.UploadDetails = { file, device };
})();
