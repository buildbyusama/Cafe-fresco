// Admin image uploads (category + product, add + edit) never write to the server disk when Cloudinary is used
// (Vercel's disk is read-only). Run against a local API with CLOUDINARY_URL set: API=http://localhost:3000;
// and against one started with STORAGE_DRIVER=local: API=http://localhost:3090 DRIVER=local. Cleans up.
const fs = require('fs');
const path = require('path');
const BE = path.join(__dirname, '..', 'cafeFresco-backend');
require(path.join(BE, 'node_modules/dotenv')).config({ path: path.join(BE, '.env') });
const A = process.env.API || 'http://localhost:3000';
const LOCAL = process.env.DRIVER === 'local';
let fails = 0;
const ok = (c, t) => { console.log((c ? 'PASS ' : 'FAIL ') + t); if (!c) fails++; };
const PUB = path.join(BE, 'public', 'images');
const listFiles = () => ['product', 'category'].flatMap((d) => (fs.existsSync(path.join(PUB, d)) ? fs.readdirSync(path.join(PUB, d)).map((f) => `${d}/${f}`) : []));
const img = fs.readFileSync(path.join(PUB, 'product', fs.readdirSync(path.join(PUB, 'product')).find((f) => /\.(png|jpe?g|webp)$/i.test(f))));

(async () => {
    const lr = await fetch(A + '/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.ADMIN_SEED_EMAIL, password: process.env.ADMIN_SEED_PASSWORD }) });
    const cookie = lr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const form = (fields, withImage = true) => {
        const f = new FormData();
        for (const [k, v] of Object.entries(fields)) f.append(k, v);
        if (withImage) f.append('image', new Blob([img], { type: 'image/png' }), 'test.png');
        return f;
    };
    const send = async (method, p, body) => {
        const r = await fetch(A + p, { method, headers: { cookie }, body });
        let j = {};
        try { j = await r.json(); } catch { /* empty */ }
        return { s: r.status, j };
    };
    const before = listFiles();
    const T = Date.now();

    // category: add with image, edit with a new image
    let x = await send('POST', '/category/add', form({ title: `Upload Cat ${T}`, description: 'upload test' }));
    const cat = x.j.category || x.j.newCategory || x.j.data || x.j;
    const catId = cat?._id;
    ok([200, 201].includes(x.s) && catId, `add category with image → ${x.s} ${x.j.message || ''}`);
    const catImg = cat?.image || '';
    ok(LOCAL ? catImg.startsWith('/images/category/') : catImg.startsWith('https://res.cloudinary.com/'), `category image stored ${LOCAL ? 'locally' : 'on Cloudinary'}: ${catImg.slice(0, 60)}`);
    x = await send('PUT', `/category/update/${catId}`, form({ title: `Upload Cat ${T} edited`, description: 'upload test' }));
    ok(x.s === 200, `edit category with a new image → ${x.s} ${x.j.message || ''}`);

    // product: add with image, edit with a new image
    x = await send('POST', '/product/add', form({ title: `Upload Dish ${T}`, description: 'Upload test dish', price: '9.5', discount: '0', category: catId, isActive: 'false', stock: '5' }));
    const prod = x.j.product || x.j.data || x.j;
    const prodId = prod?._id;
    ok([200, 201].includes(x.s) && prodId, `add product with image → ${x.s} ${x.j.message || ''}`);
    const prodImg = prod?.image || '';
    ok(LOCAL ? prodImg.startsWith('/images/product/') : prodImg.startsWith('https://res.cloudinary.com/'), `product image stored ${LOCAL ? 'locally' : 'on Cloudinary'}: ${prodImg.slice(0, 60)}`);
    if (!LOCAL && prodImg) ok((await fetch(prodImg)).status === 200, 'product image loads from Cloudinary');
    x = await send('PUT', `/product/update/${prodId}`, form({ title: `Upload Dish ${T} edited`, price: '10' }));
    ok(x.s === 200, `edit product with a new image → ${x.s} ${x.j.message || ''}`);
    x = await send('POST', '/product/add', form({ title: `Upload Dish ${T} noimg`, description: 'No image', price: '3', category: catId, isActive: 'false', stock: '5' }, false));
    const noImgId = (x.j.product || x.j.data || x.j)?._id;
    ok([200, 201].includes(x.s), 'add product without an image still works');
    x = await send('POST', '/product/add', (() => { const f = form({ title: `Upload Dish ${T} bad`, price: '3', category: catId }, false); f.append('image', new Blob(['not an image'], { type: 'text/plain' }), 'x.txt'); return f; })());
    ok(x.s === 400 && /Only images/.test(x.j.message), 'non-image file rejected');

    const after = listFiles();
    const added = after.filter((f) => !before.includes(f));
    ok(LOCAL ? added.length >= 2 : added.length === 0, LOCAL ? `local driver saved ${added.length} file(s) on disk` : 'Cloudinary driver wrote nothing to the server disk');

    // cleanup
    for (const id of [prodId, noImgId].filter(Boolean)) await send('DELETE', `/product/delete/${id}`);
    if (catId) await send('DELETE', `/category/delete/${catId}`);
    if (LOCAL) for (const f of listFiles().filter((f) => !before.includes(f))) fs.unlinkSync(path.join(PUB, f));
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('ERR', e.stack); process.exit(1); });
