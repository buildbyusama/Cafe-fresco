// Remove leftover automated-test data: QA categories/products, test customer accounts (@x.com, @example.com, @qaui5.x)
// and everything that belongs to them, and QA discount codes. Real menu, real customers, admins and partners stay.
//   DB_URI=... node scripts/cleanTestData.js                 dry run (counts only)
//   DB_URI=... node scripts/cleanTestData.js --apply         delete
// Open test orders are cancelled first so any stock they reserved goes back.
require('dotenv').config();
const mongoose = require('mongoose');

const TEST_TITLE = /^(qa|qae2e)/i;
const TEST_EMAIL = /@(x\.com|example\.com|qaui5\.x)$/i;
const TEST_CODE = /^(TEN|ONCE|NINE)\d{6}$/;

(async () => {
    const apply = process.argv.includes('--apply');
    await mongoose.connect(process.env.DB_URI);
    const db = mongoose.connection.db;
    const col = (n) => db.collection(n);

    const testCats = (await col('categories').find({ title: TEST_TITLE }).project({ _id: 1 }).toArray()).map((c) => c._id);
    const testProds = (await col('products').find({ $or: [{ title: TEST_TITLE }, { category: { $in: testCats } }] }).project({ _id: 1, title: 1, image: 1 }).toArray());
    // safety: never touch a product with a real photo or a non-test name
    const unsafe = testProds.filter((p) => !TEST_TITLE.test(p.title) || /res\.cloudinary/.test(p.image || ''));
    if (unsafe.length) throw new Error(`Refusing: ${unsafe.length} product(s) in test categories look real: ${unsafe.map((p) => p.title).join(', ')}`);
    const prodIds = testProds.map((p) => p._id);
    const users = (await col('users').find({ email: TEST_EMAIL }).project({ _id: 1 }).toArray()).map((u) => u._id);
    if (await col('partners').countDocuments({ user: { $in: users } })) throw new Error('Refusing: a partner belongs to a test account');
    const orders = await col('orders').find({ userId: { $in: users } }).project({ _id: 1, orderStatus: 1, products: 1, stockRestored: 1 }).toArray();
    const orderIds = orders.map((o) => o._id);
    const open = orders.filter((o) => !['cancelled', 'completed'].includes(o.orderStatus));

    const plan = {
        categories: testCats.length,
        products: prodIds.length,
        inventories: await col('inventories').countDocuments({ productId: { $in: prodIds } }),
        users: users.length,
        orders: orderIds.length,
        openOrdersToCancelFirst: open.length,
        payments: await col('payments').countDocuments({ $or: [{ orderId: { $in: orderIds } }, { userId: { $in: users } }] }),
        carts: await col('carts').countDocuments({ userId: { $in: users } }),
        wishlists: await col('wishlists').countDocuments({ userId: { $in: users } }),
        reviews: await col('reviews').countDocuments({ $or: [{ user: { $in: users } }, { product: { $in: prodIds } }] }),
        addresses: await col('addresses').countDocuments({ userId: { $in: users } }),
        chatSessions: await col('chatsessions').countDocuments({ userId: { $in: users } }),
        userEvents: await col('userevents').countDocuments({ $or: [{ userId: { $in: users } }, { productId: { $in: prodIds } }] }),
        userInterests: await col('userinterests').countDocuments({ userId: { $in: users } }),
        orderNotifications: await col('notifications').countDocuments({ orderId: { $in: orderIds } }),
        discountCodes: await col('discountcodes').countDocuments({ code: TEST_CODE }),
        cartItemsInRealCarts: await col('carts').countDocuments({ userId: { $nin: users }, 'items.productId': { $in: prodIds } }),
    };
    console.log(JSON.stringify(plan, null, 2));
    if (!apply) {
        console.log('Dry run. Add --apply to delete.');
        return mongoose.disconnect();
    }

    // 1. open test orders: cancel through the normal path (stock back exactly once, codes released)
    const { cancelOrder } = require('../services/orderService');
    for (const o of open) await cancelOrder(o._id, { byType: 'system' }).catch((e) => console.log('cancel failed', String(o._id), e.message));

    // 2. delete
    const sessions = (await col('chatsessions').find({ userId: { $in: users } }).project({ _id: 1 }).toArray()).map((s) => s._id);
    const r = {};
    r.chatMessages = (await col('chatmessages').deleteMany({ sessionId: { $in: sessions } })).deletedCount;
    r.chatSessions = (await col('chatsessions').deleteMany({ _id: { $in: sessions } })).deletedCount;
    r.orderNotifications = (await col('notifications').deleteMany({ orderId: { $in: orderIds } })).deletedCount;
    r.payments = (await col('payments').deleteMany({ $or: [{ orderId: { $in: orderIds } }, { userId: { $in: users } }] })).deletedCount;
    r.orders = (await col('orders').deleteMany({ _id: { $in: orderIds } })).deletedCount;
    r.carts = (await col('carts').deleteMany({ userId: { $in: users } })).deletedCount;
    r.wishlists = (await col('wishlists').deleteMany({ userId: { $in: users } })).deletedCount;
    r.reviews = (await col('reviews').deleteMany({ $or: [{ user: { $in: users } }, { product: { $in: prodIds } }] })).deletedCount;
    r.addresses = (await col('addresses').deleteMany({ userId: { $in: users } })).deletedCount;
    r.userEvents = (await col('userevents').deleteMany({ $or: [{ userId: { $in: users } }, { productId: { $in: prodIds } }] })).deletedCount;
    r.userInterests = (await col('userinterests').deleteMany({ userId: { $in: users } })).deletedCount;
    r.realCartItemsRemoved = (await col('carts').updateMany({}, { $pull: { items: { productId: { $in: prodIds } } } })).modifiedCount;
    r.realWishlistItemsRemoved = (await col('wishlists').updateMany({}, { $pull: { products: { $in: prodIds }, items: { productId: { $in: prodIds } } } })).modifiedCount;
    r.inventories = (await col('inventories').deleteMany({ productId: { $in: prodIds } })).deletedCount;
    r.products = (await col('products').deleteMany({ _id: { $in: prodIds } })).deletedCount;
    r.categories = (await col('categories').deleteMany({ _id: { $in: testCats } })).deletedCount;
    r.discountCodes = (await col('discountcodes').deleteMany({ code: TEST_CODE })).deletedCount;
    r.users = (await col('users').deleteMany({ _id: { $in: users } })).deletedCount;
    console.log('Deleted:', JSON.stringify(r, null, 2));
    await mongoose.disconnect();
})().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
