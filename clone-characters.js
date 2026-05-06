const mysql = require('mysql2/promise');

const DB = {
  host: '127.0.0.1',
  port: 3306,
  user: 'acore',
  password: 'acore',
};

const SOURCE_CHAR_NAME = 'Yantest';
const TOTAL_BOTS = 500;
const ACCOUNT_PREFIX = 'STRESSBOT';

function generateBotName(index) {
  const base = 'Bot';
  const n = index;
  const c0 = String.fromCharCode(97 + (n % 26));
  const c1 = String.fromCharCode(97 + (Math.floor(n / 26) % 26));
  const c2 = String.fromCharCode(97 + (Math.floor(n / 676) % 26));
  return base + c2 + c1 + c0;
}

const TABLES_TO_CLONE = [
  { table: 'characters', guidCol: 'guid', extraCols: { online: 0, at_login: 0, deleteInfos_Account: null, deleteInfos_Name: null, deleteDate: null } },
  { table: 'character_account_data', guidCol: 'guid' },
  { table: 'character_achievement_progress', guidCol: 'guid' },
  { table: 'character_action', guidCol: 'guid' },
  { table: 'character_aura', guidCol: 'guid' },
  { table: 'character_homebind', guidCol: 'guid' },
  { table: 'character_queststatus', guidCol: 'guid' },
  { table: 'character_queststatus_daily', guidCol: 'guid' },
  { table: 'character_queststatus_monthly', guidCol: 'guid' },
  { table: 'character_queststatus_rewarded', guidCol: 'guid' },
  { table: 'character_queststatus_seasonal', guidCol: 'guid' },
  { table: 'character_queststatus_weekly', guidCol: 'guid' },
  { table: 'character_reputation', guidCol: 'guid' },
  { table: 'character_settings', guidCol: 'guid' },
  { table: 'character_skills', guidCol: 'guid' },
  { table: 'character_spell', guidCol: 'guid' },
  { table: 'character_spell_cooldown', guidCol: 'guid' },
  { table: 'character_stats', guidCol: 'guid' },
  { table: 'character_talent', guidCol: 'guid' },
  { table: 'character_inventory', guidCol: 'guid', itemGuids: true, skipMainLoop: true },
  { table: 'character_arena_stats', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_banned', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_battleground_random', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_brew_of_the_month', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_declinedname', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_entry_point', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_equipmentsets', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_gifts', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_glyphs', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_instance', guidCol: 'guid', skipIfEmpty: true },
  { table: 'character_social', guidCol: 'guid', skipIfEmpty: true },
];

function escape(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    const hh = String(val.getHours()).padStart(2, '0');
    const mm = String(val.getMinutes()).padStart(2, '0');
    const ss = String(val.getSeconds()).padStart(2, '0');
    return `'${y}-${m}-${d} ${hh}:${mm}:${ss}'`;
  }
  if (Buffer.isBuffer(val)) {
    const hex = val.toString('hex');
    return `X'${hex}'`;
  }
  if (val instanceof Uint8Array) {
    const hex = Buffer.from(val).toString('hex');
    return `X'${hex}'`;
  }
  if (typeof val === 'string') return "'" + val.replace(/'/g, "\\'") + "'";
  return "'" + String(val).replace(/'/g, "\\'") + "'";
}

function buildInsert(table, row) {
  const columns = Object.keys(row);
  const values = columns.map(c => escape(row[c]));
  return `INSERT INTO \`${table}\` (${columns.map(c => '`' + c + '`').join(', ')}) VALUES (${values.join(', ')})`;
}

async function main() {
  const authConn = await mysql.createConnection({ ...DB, database: 'acore_auth' });
  const charConn = await mysql.createConnection({ ...DB, database: 'acore_characters' });

  console.log('Fetching source character data...');
  const [sourceRows] = await charConn.execute('SELECT * FROM characters WHERE name = ?', [SOURCE_CHAR_NAME]);
  if (sourceRows.length === 0) {
    console.error(`Character "${SOURCE_CHAR_NAME}" not found!`);
    process.exit(1);
  }
  const source = sourceRows[0];
  console.log(`Found "${SOURCE_CHAR_NAME}" - guid: ${source.guid}, account: ${source.account}, level: ${source.level}`);

  console.log('Fetching target accounts...');
  const [accountRows] = await authConn.query(
    `SELECT id, username FROM account WHERE username LIKE '${ACCOUNT_PREFIX}%' ORDER BY id LIMIT ${TOTAL_BOTS}`
  );
  if (accountRows.length < TOTAL_BOTS) {
    console.error(`Only found ${accountRows.length} accounts, need ${TOTAL_BOTS}`);
    process.exit(1);
  }
  console.log(`Found ${accountRows.length} target accounts (${accountRows[0].username} to ${accountRows[accountRows.length - 1].username})`);

  const sourceGuid = source.guid;

  // Fetch all source data from each table
  const sourceData = {};
  for (const t of TABLES_TO_CLONE) {
    const [rows] = await charConn.query(`SELECT * FROM ${t.table} WHERE ${t.guidCol} = ?`, [sourceGuid]);
    sourceData[t.table] = rows;
    if (rows.length > 0) {
      console.log(`  ${t.table}: ${rows.length} row(s)`);
    }
  }

  // Fetch inventory item data
  const [itemRows] = await charConn.query(
    'SELECT * FROM item_instance WHERE guid IN (SELECT item FROM character_inventory WHERE guid = ?)',
    [sourceGuid]
  );
  sourceData['item_instance'] = itemRows;
  if (itemRows.length > 0) {
    console.log(`  item_instance: ${itemRows.length} row(s)`);
  }

  // Find next available character guid; use safe high start for items
  const [maxCharRows] = await charConn.query('SELECT MAX(guid) as max_guid FROM characters');
  let nextCharGuid = Math.max(1003, (maxCharRows[0].max_guid || 1002) + 1);
  let nextItemGuid = 100000;

  console.log(`\nStarting GUID: char=${nextCharGuid}, item=${nextItemGuid}`);
  console.log(`Cloning ${TOTAL_BOTS} characters...\n`);

  let successCount = 0;
  let failCount = 0;
  const startTime = Date.now();

  for (let i = 0; i < accountRows.length; i++) {
    const account = accountRows[i];
    const charGuid = nextCharGuid++;
    const charName = generateBotName(i);

    try {
      await charConn.query('START TRANSACTION');

      try {
        for (const t of TABLES_TO_CLONE) {
          const rows = sourceData[t.table];
          if (rows.length === 0 && t.skipIfEmpty) continue;
          if (rows.length === 0 && t.table !== 'character_inventory') continue;
          if (t.skipMainLoop) continue;

          for (const row of rows) {
            const newRow = { ...row };
            newRow[t.guidCol] = charGuid;

            if (t.table === 'characters') {
              newRow.account = account.id;
              newRow.name = charName;
              Object.assign(newRow, t.extraCols);
            }

            await charConn.query(buildInsert(t.table, newRow));
          }
        }

        // Clone item_instance with new guids, update character_inventory
        if (sourceData['item_instance'].length > 0) {
          const oldToNewItemGuid = {};

          for (const itemRow of sourceData['item_instance']) {
            const oldGuid = itemRow.guid;
            const newItemGuid = nextItemGuid++;
            oldToNewItemGuid[oldGuid] = newItemGuid;

            const newItem = { ...itemRow, guid: newItemGuid, owner_guid: charGuid };
            await charConn.query(buildInsert('item_instance', newItem));
          }

          for (const invRow of sourceData['character_inventory']) {
            const newItemGuid = oldToNewItemGuid[invRow.item] || invRow.item;
            await charConn.query(
              `INSERT INTO character_inventory (guid, bag, slot, item) VALUES (${charGuid}, ${invRow.bag}, ${invRow.slot}, ${newItemGuid})`
            );
          }
        }

        await charConn.query('COMMIT');
        successCount++;

        if ((successCount % 25 === 0) || successCount === 1) {
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          console.log(`  ${successCount}/${TOTAL_BOTS} - ${charName} -> ${account.username} (guid=${charGuid}) [${elapsed}s]`);
        }
      } catch (err) {
        await charConn.query('ROLLBACK');
        throw err;
      }
    } catch (err) {
      failCount++;
      console.error(`  FAIL: ${charName} -> ${account.username}: ${err.message}`);
    }
  }

  const totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n=== DONE ===`);
  console.log(`Success: ${successCount}/${TOTAL_BOTS}`);
  console.log(`Failed: ${failCount}`);
  console.log(`Time: ${totalElapsed}s`);

  if (successCount > 0) {
    console.log('\nVerifying...');
    const [verifyRows] = await charConn.query(
      "SELECT COUNT(*) as cnt FROM characters WHERE name LIKE 'Bot%'"
    );
    console.log(`  Bot characters in DB: ${verifyRows[0].cnt}`);

    const [sampleRows] = await charConn.query(
      "SELECT c.name, c.guid, c.account, a.username FROM characters c JOIN acore_auth.account a ON c.account = a.id WHERE c.name LIKE 'Bot%' ORDER BY c.name LIMIT 5"
    );
    for (const r of sampleRows) {
      console.log(`  ${r.name} (guid=${r.guid}) -> account ${r.username} (id=${r.account})`);
    }
  }

  await authConn.end();
  await charConn.end();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
