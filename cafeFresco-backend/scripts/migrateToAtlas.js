// Copy every collection (documents + indexes) from one MongoDB to another.
// Usage: SOURCE_URI=mongodb://127.0.0.1:27017/cafefresco TARGET_URI="<atlas uri>" node scripts/migrateToAtlas.js
// Target collections with the same name are dropped and replaced.
const { MongoClient } = require('mongodb');

const { SOURCE_URI, TARGET_URI } = process.env;
if (!SOURCE_URI || !TARGET_URI) {
    console.error('Set SOURCE_URI and TARGET_URI');
    process.exit(1);
}

(async () => {
    const src = new MongoClient(SOURCE_URI);
    const dst = new MongoClient(TARGET_URI, { serverSelectionTimeoutMS: 20000 });
    try {
        await Promise.all([src.connect(), dst.connect()]);
        const from = src.db();
        const to = dst.db();
        console.log(`Copying ${from.databaseName} -> ${to.databaseName}`);

        for (const { name, type } of await from.listCollections().toArray()) {
            if (type !== 'collection' || name.startsWith('system.')) continue;
            await to.collection(name).drop().catch(() => {});
            await to.createCollection(name);

            let batch = [];
            let count = 0;
            for await (const doc of from.collection(name).find()) {
                batch.push(doc);
                if (batch.length === 1000) {
                    await to.collection(name).insertMany(batch, { ordered: false });
                    count += batch.length;
                    batch = [];
                }
            }
            if (batch.length) {
                await to.collection(name).insertMany(batch, { ordered: false });
                count += batch.length;
            }

            const indexes = (await from.collection(name).indexes())
                .filter((i) => i.name !== '_id_')
                .map(({ v, ns, ...spec }) => spec);
            if (indexes.length) await to.collection(name).createIndexes(indexes);

            console.log(`  ${name}: ${count} docs, ${indexes.length} indexes`);
        }
        console.log('Done');
    } catch (err) {
        console.error('Migration failed:', err.message);
        process.exitCode = 1;
    } finally {
        await Promise.all([src.close(), dst.close()]);
    }
})();
