import database from '../src/config/database.js';
import { resolveDatabaseSettings } from '../src/config/databaseSettings.js';
import { initializeAssociations, Branch } from '../src/models/index.js';
import { runWithBranchContext } from '../src/utils/branchContext.js';
import { assertSafeTestDatabase } from './safety.js';
import { seedAuthUsers } from './01_authUsers.js';
import { seedCatalog } from './02_catalog.js';
import { seedRecipesInventory } from './03_recipesInventory.js';
import { seedOperations } from './04_operations.js';
import { seedSupporting } from './05_supporting.js';
import { validateSeedData } from './06_validate.js';

async function main() {
    const databaseSettings = resolveDatabaseSettings();
    assertSafeTestDatabase();
    initializeAssociations();
    await database.connect();

    const mainBranch = await Branch.findOne({ where: { code: 'MAIN' } });
    if (!mainBranch) throw new Error('The MAIN branch must exist before running seed data.');
    const report = await runWithBranchContext(mainBranch.id, () => database.sequelize.transaction(async (transaction) => {
        const users = await seedAuthUsers(transaction);
        const catalog = await seedCatalog(transaction);
        const recipesInventory = await seedRecipesInventory(transaction);
        const operations = await seedOperations(transaction);
        const supporting = await seedSupporting(transaction);
        const validation = await validateSeedData(transaction);
        return { users, catalog, recipesInventory, operations, supporting, validation };
    }));

    console.log(JSON.stringify({
        message: 'Realistic non-production seed completed.',
        database: databaseSettings.database,
        schema: databaseSettings.schema,
        inserted: report,
    }, null, 2));
}

main()
    .catch((error) => {
        console.error(`Realistic seeding failed: ${error.message}`);
        console.error(error.stack);
        process.exitCode = 1;
    })
    .finally(async () => {
        await database.sequelize.close();
    });
