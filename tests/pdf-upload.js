// Upload a small generated PDF to the RAG documents endpoint and report the result, then delete it.
// API=https://api.cafe-fresco.shop (live) or http://localhost:3000 (local). Needs admin credentials from .env or env.
const path = require('path');
const BE = path.join(__dirname, '..', 'cafeFresco-backend');
require(path.join(BE, 'node_modules/dotenv')).config({ path: path.join(BE, '.env') });
const PDFDocument = require('pdfkit');
const A = process.env.API || 'http://localhost:3000';

const makePdf = () => new Promise((resolve) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(14).text('Cafe Fresco PDF upload check');
    doc.moveDown().fontSize(11).text('Our kitchen opens at 11am. Catering orders need 48 hours notice. This document checks that PDFs can be read after deployment.');
    doc.end();
});

(async () => {
    const lr = await fetch(A + '/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.ADMIN_EMAIL || process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_PASSWORD || process.env.ADMIN_SEED_PASSWORD }) });
    const cookie = lr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const f = new FormData();
    f.append('file', new Blob([await makePdf()], { type: 'application/pdf' }), 'pdf-upload-check.pdf');
    f.append('title', `PDF upload check ${Date.now()}`);
    const r = await fetch(A + '/documents', { method: 'POST', headers: { cookie }, body: f });
    const j = await r.json().catch(() => ({}));
    const doc = j.document || j.doc || j;
    console.log('upload', r.status, '|', j.message || '', '| status:', doc.status, '| error:', doc.error || doc.lastError || '', '| pages:', doc.pages, '| chunks:', doc.chunkCount ?? doc.chunks);
    if (doc._id) {
        const d = await fetch(A + '/documents/' + doc._id, { method: 'DELETE', headers: { cookie } });
        console.log('cleanup delete', d.status);
    }
    process.exit(r.ok && !/fail/i.test(String(doc.status)) ? 0 : 1);
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
