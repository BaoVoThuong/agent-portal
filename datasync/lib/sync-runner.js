const crypto = require("node:crypto");
const { parseCsv } = require("./csv");
const { fetchSheetCsv } = require("./google-sheet");
const { rowToRecord } = require("./transform");
const { callSupabaseRpc, countSupabaseRows, upsertSupabase } = require("./supabase");

// provider_address is a retained legacy snapshot. Provider List/Finder now use
// provider_directory, so the legacy provider Sheet must not be refreshed again.
const TARGET_TABLES = new Set(["pc_raw_data", "health_raw_data"]);
const AFTER_SYNC_RPCS = new Set(["refresh_pc_mart", "refresh_health_mart"]);

function validateSyncConfig(config, batchSize) {
  if (!config || !TARGET_TABLES.has(config.table)) {
    throw new Error(`Unsupported sync target: ${config?.table ?? "unknown"}`);
  }
  if (typeof config.sheetId !== "string" || config.sheetId.trim() === "") {
    throw new Error(`[${config.name}] sheetId is required`);
  }
  if (typeof config.gid !== "string" || config.gid.trim() === "") {
    throw new Error(`[${config.name}] gid is required`);
  }
  if (config.afterSyncRpc && !AFTER_SYNC_RPCS.has(config.afterSyncRpc)) {
    throw new Error(`[${config.name}] unsupported afterSyncRpc: ${config.afterSyncRpc}`);
  }
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error(`[${config.name}] batch size must be a positive integer`);
  }
}

async function buildRecords(config, options = {}) {
  const csv = await fetchSheetCsv(config.sheetId, config.gid);
  const parsed = parseCsv(csv);
  const headers = parsed[0] ?? [];
  const dataRows = parsed.slice(1);
  const limitedRows = options.limit ? dataRows.slice(0, options.limit) : dataRows;
  const syncedAt = new Date().toISOString();

  const records = limitedRows.map((row, index) => {
    return rowToRecord({
      config,
      headers,
      row,
      rowIndex: index,
      syncedAt,
    });
  });

  return {
    headers,
    totalRows: dataRows.length,
    records,
  };
}

// A sync replaces every row of its tab, so a tab caught half-rewritten (the Sheet's own
// Apps Script clears it before writing), a renamed header or an accidental --limit would
// silently wipe the table. Refuse those before anything is staged.
async function assertSafeToReplace(config, result, options = {}) {
  const missing = config.columns
    .filter((column) => ![column.source, ...(column.aliases ?? [])].some((name) => result.headers.includes(name)))
    .map((column) => column.source);
  if (missing.length > 0) {
    throw new Error(`[${config.name}] Sheet is missing column(s): ${missing.join(", ")}. Nothing was replaced.`);
  }

  const incoming = result.records.length;
  if (incoming === 0) {
    throw new Error(`[${config.name}] Sheet returned no data rows. Nothing was replaced.`);
  }

  if (!config.minRowRatio || options.allowShrink) return;
  const current = await countSupabaseRows(config.table, {
    source_sheet_id: config.sheetId,
    source_gid: config.gid,
  });
  if (current > 0 && incoming < current * config.minRowRatio) {
    throw new Error(
      `[${config.name}] Sheet has ${incoming} rows but ${config.table} holds ${current}; ` +
        `refusing to drop more than ${Math.round((1 - config.minRowRatio) * 100)}%. ` +
        `If the drop is real, rerun with --allow-shrink. Nothing was replaced.`
    );
  }
}

async function syncConfig(config, options = {}) {
  const batchSize = options.batchSize ?? config.batchSize ?? 500;
  validateSyncConfig(config, batchSize);

  if (options.resumeRun) {
    const insertedCount = await callSupabaseRpc("finalize_sheet_sync", {
      p_run_id: options.resumeRun,
      p_target_table: config.table,
      p_source_sheet_id: config.sheetId,
      p_source_gid: config.gid,
    });
    console.log(`[${config.name}] Resumed and finalized ${insertedCount ?? "staged"} rows`);

    if (config.afterSyncRpc) {
      await callSupabaseRpc(config.afterSyncRpc);
      console.log(`[${config.name}] Ran ${config.afterSyncRpc}`);
    }
    return;
  }

  const result = await buildRecords(config, options);

  if (options.dryRun) {
    console.log(
      `Dry run: parsed ${result.records.length} records from ${result.totalRows} sheet rows.`
    );
    if (!options.limit) {
      try {
        await assertSafeToReplace(config, result, options);
        console.log("Replace check: OK");
      } catch (error) {
        console.log(`Replace check: WOULD REFUSE — ${error.message}`);
      }
    }
    console.log("Config:", config.name);
    console.log("Table:", config.table);
    console.log("Headers:", result.headers.join(", "));
    console.log("First record:", JSON.stringify(result.records[0] ?? null, null, 2));
    return;
  }

  await assertSafeToReplace(config, result, options);

  const runId = crypto.randomUUID();
  console.log(`[${config.name}] Sync run ${runId}`);
  await callSupabaseRpc("begin_sheet_sync", {
    p_run_id: runId,
    p_target_table: config.table,
    p_source_sheet_id: config.sheetId,
    p_source_gid: config.gid,
  });

  const stagingRecords = result.records.map((record) => ({
    run_id: runId,
    target_table: config.table,
    source_sheet_id: config.sheetId,
    source_gid: config.gid,
    source_row_number: record.source_row_number,
    // jsonb_populate_record explicitly supplies every target column during
    // finalize, so preserve the DB default's not-null created_at contract.
    payload: { ...record, created_at: record.synced_at },
  }));
  for (let i = 0; i < result.records.length; i += batchSize) {
    const batch = stagingRecords.slice(i, i + batchSize);
    await upsertSupabase(batch, "sheet_sync_staging", {
      onConflict:
        "run_id,target_table,source_sheet_id,source_gid,source_row_number",
    });
    console.log(
      `[${config.name}] Synced ${Math.min(i + batch.length, result.records.length)} / ${result.records.length}`
    );
  }

  let insertedCount;
  try {
    insertedCount = await callSupabaseRpc("finalize_sheet_sync", {
      p_run_id: runId,
      p_target_table: config.table,
      p_source_sheet_id: config.sheetId,
      p_source_gid: config.gid,
    });
  } catch (error) {
    if (String(error?.message ?? "").includes("SUPERSEDED_RUN")) {
      console.error(`[${config.name}] Promotion refused: a newer run of this tab already finalized. Nothing to resume.`);
      throw error;
    }
    // Staged rows survive a failed promotion (it rolls back as one unit), so
    // the upload does not have to be repeated once the cause is fixed.
    console.error(
      `[${config.name}] Promotion failed; the live table is unchanged. After fixing the cause, resume with:\n` +
        `  node datasync/sync.js --config ${config.name} --resume-run ${runId}`
    );
    throw error;
  }
  console.log(`[${config.name}] Finalized ${insertedCount ?? result.records.length} rows`);

  if (config.afterSyncRpc) {
    await callSupabaseRpc(config.afterSyncRpc);
    console.log(`[${config.name}] Ran ${config.afterSyncRpc}`);
  }
}

module.exports = {
  buildRecords,
  syncConfig,
};
