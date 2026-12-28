// Syllabase's demo: small real files for the sample's materials and hand-ins, made in the browser.
window.DemoFiles = (() => {
    'use strict';
    const bytes = text => Uint8Array.from(text, c => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63));
    const escape = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    // One A4 page: a title and a few lines.
    function pdf(title, lines = []) {
        const safe = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([\\()])/g, '\\$1');
        const page = `BT /F1 26 Tf 60 740 Td (${safe(title)}) Tj /F2 13 Tf 0 -22 Td ${lines.map(l => `0 -20 Td (${safe(l)}) Tj`).join(' ')} ET 0.22 0.29 0.67 RG 3 w 60 728 m 200 728 l S`;
        const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>>>',
            `<</Length ${page.length}>>stream\n${page}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
        let out = '%PDF-1.4\n';
        const at = parts.map((p, i) => { const start = out.length; out += `${i + 1} 0 obj${p}\nendobj\n`; return start; }), end = out.length;
        out += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${parts.length + 1}/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`;
        return new Blob([bytes(out)], { type: 'application/pdf' });
    }

    // A ZIP without compression, enough for a small Word file.
    const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = data => { let c = 0xffffffff; for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    function zip(files, type) {
        const out = [], list = []; let at = 0;
        const head = (sig, more, name, data, sum) => {
            const h = new DataView(new ArrayBuffer(sig === 0x04034b50 ? 30 : 46)), o = sig === 0x04034b50 ? 0 : 2;
            h.setUint32(0, sig, true); if (o) h.setUint16(4, 20, true);
            h.setUint16(4 + o, 20, true); h.setUint16(6 + o, 0x0800, true); h.setUint16(12 + o, 0x5a21, true);
            h.setUint32(14 + o, sum, true); h.setUint32(18 + o, data.length, true); h.setUint32(22 + o, data.length, true); h.setUint16(26 + o, name.length, true);
            if (o) h.setUint32(42, more, true);
            return new Uint8Array(h.buffer);
        };
        for (const [path, text] of files) {
            const name = new TextEncoder().encode(path), data = new TextEncoder().encode(text), sum = crc(data), local = head(0x04034b50, 0, name, data, sum);
            list.push(head(0x02014b50, at, name, data, sum), name);
            out.push(local, name, data); at += local.length + name.length + data.length;
        }
        const size = list.reduce((n, p) => n + p.length, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
        return new Blob([...out, ...list, new Uint8Array(end.buffer)], { type });
    }
    function docx(title, lines = []) {
        const p = (t, big) => `<w:p><w:r><w:rPr>${big ? '<w:b/>' : ''}<w:sz w:val="${big ? 48 : 24}"/></w:rPr><w:t xml:space="preserve">${escape(t)}</w:t></w:r></w:p>`, xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
        return zip([
            ['[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
            ['_rels/.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
            ['word/document.xml', `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p(title, true)}${lines.map(l => p(l)).join('')}</w:body></w:document>`]
        ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
    const make = (name, title, lines) => (/\.docx?$/i.test(name) ? docx(title, lines) : /\.(txt|c|csv|md)$/i.test(name) ? new Blob([[title, '', ...lines].join('\n')], { type: 'text/plain' }) : pdf(title, lines));
    return { pdf, docx, make };
})();
