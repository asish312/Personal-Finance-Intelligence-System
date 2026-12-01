/**
 * PFIS Mobile Cockpit — Comprehensive Integrity & Verification Suite
 *
 * Non-destructive checks for:
 *  1. Live workbook tab presence and flexible alias/synonym header alignment.
 *  2. Period parsing ("MMM YYYY", ISO, DD/MM/YYYY, Date) and PFIS accounting invariants.
 *  3. Session-ticket auth rejection, Source Log PII isolation, and Index.html bootstrap contract.
 *  4. Existing MobileAdapter.gs bootstrap, section, detail, privacy, and E2E CRUD tests.
 *  5. Reimbursements exclusion, Queue source resolution, Rules upsert, and Accounts CRUD.
 *
 * Run `runAllPfisVerificationTests()` from the Apps Script editor.
 */

/**
 * Runs the complete verification suite and logs a pass/fail summary.
 *
 * @returns {Object} Summary of all executed checks.
 */
function runAllPfisVerificationTests() {
  console.log('=== Starting PFIS Full Verification Suite ===');
  const results = [];

  const suite = [
    { name: 'verifyLiveWorkbookHeaders', fn: verifyLiveWorkbookHeaders },
    { name: 'verifyParsersAndAccountingInvariants', fn: verifyParsersAndAccountingInvariants },
    { name: 'verifySecurityAndPrivacyGuards', fn: verifySecurityAndPrivacyGuards },
    { name: 'testMobileBootstrap', fn: testMobileBootstrap },
    { name: 'testMobileSections', fn: testMobileSections },
    { name: 'testTransactionDetail', fn: testTransactionDetail },
    { name: 'testPrivacySettings', fn: testPrivacySettings },
    { name: 'testEndToEndCrudAndAccounting', fn: testEndToEndCrudAndAccounting },
    { name: 'verifyQueueAccountsAndReimbursements', fn: verifyQueueAccountsAndReimbursements }
  ];

  suite.forEach(item => {
    try {
      item.fn();
      results.push({ test: item.name, status: 'PASS' });
      console.log('[PASS] ' + item.name);
    } catch (err) {
      results.push({ test: item.name, status: 'FAIL', error: err.message });
      console.error('[FAIL] ' + item.name + ': ' + err.message);
      throw new Error('Verification failed at "' + item.name + '": ' + err.message);
    }
  });

  console.log('=== All ' + results.length + ' PFIS Verification Checks PASSED ===');
  return { success: true, passed: results.length, results: results };
}

/**
 * Verifies that all expected workbook tabs exist and that headers match
 * using flexible normalized alias/synonym matching without modifying any data.
 */
function verifyLiveWorkbookHeaders() {
  const ss = openPfisSpreadsheet_();
  const expectedSpecs = [
    {
      sheet: PFIS_SHEET_NAMES.transactions,
      columns: [
        { aliases: ['transaction id', 'txn id', 'id'] },
        { aliases: ['datetime', 'date time', 'timestamp', 'date'] },
        { aliases: ['amount', 'txn amount'] },
        { aliases: ['bank'] },
        { aliases: ['account type'] },
        { aliases: ['merchant', 'raw merchant'] },
        { aliases: ['category'] },
        { aliases: ['user notes', 'notes', 'purpose'] },
        { aliases: ['type', 'txn type', 'transaction type'] },
        { aliases: ['instrument', 'payment instrument'] },
        { aliases: ['account', 'account code'] },
        { aliases: ['card name', 'card'] },
        { aliases: ['is recurring', 'recurring'] },
        { aliases: ['is internal transfer', 'internal transfer'] },
        { aliases: ['needs review'] },
        { aliases: ['review status'] },
        { aliases: ['validation flag'] },
        { aliases: ['merchant cleaned', 'cleaned merchant'] },
        { aliases: ['is investment', 'investment'] },
        { aliases: ['is card payment', 'card payment'] },
        { aliases: ['budget month'] },
        { aliases: ['income month'] }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.rejectedArchive,
      columns: [
        { aliases: ['transaction id', 'txn id', 'id'] },
        { aliases: ['datetime', 'date time', 'date'] },
        { aliases: ['amount'] },
        { aliases: ['merchant'] },
        { aliases: ['category'] },
        { aliases: ['review reason', 'reason', 'archive reason'], optional: true },
        { aliases: ['merchant cleaned'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.changeLog,
      columns: [
        { aliases: ['change id', 'id'] },
        { aliases: ['transaction id', 'txn id'] },
        { aliases: ['changed at', 'timestamp', 'date'] },
        { aliases: ['target table', 'table'], optional: true },
        { aliases: ['actor', 'user', 'changed by'] },
        { aliases: ['field', 'column'] },
        { aliases: ['old value'] },
        { aliases: ['new value'] },
        { aliases: ['reason'] },
        { aliases: ['request id'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.sources,
      columns: [
        { aliases: ['source id', 'id'] },
        { aliases: ['received at', 'timestamp', 'date'] },
        { aliases: ['source type', 'channel', 'source'] },
        { aliases: ['source hash', 'message hash', 'hash'] },
        { aliases: ['parse status', 'status'] },
        { aliases: ['extracted amount', 'amount'], optional: true },
        { aliases: ['linked transaction id', 'linked txn id', 'transaction id', 'txn id', 'matched transaction id', 'matched txn id'], optional: true },
        { aliases: ['processing error', 'error', 'error message'], optional: true },
        { aliases: ['archived', 'is archived', 'archive', 'archive status'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.categories,
      columns: [
        { aliases: ['category', 'category name'] },
        { aliases: ['active', 'is active', 'enabled'], optional: true },
        { aliases: ['super category', 'group'], optional: true },
        { aliases: ['description', 'notes'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.monthlySummary,
      columns: [
        { aliases: ['month', 'period', 'budget month'] },
        { aliases: ['income', 'total income', 'eligible income'] },
        { aliases: ['expenses', 'total expenses', 'net consumption'] },
        { aliases: ['net cash', 'surplus', 'net'], optional: true },
        { aliases: ['credit card payments', 'card payments', 'card settlements'], optional: true },
        { aliases: ['savings rate', 'savings rate pct', 'savings'], optional: true },
        { aliases: ['budget income', 'budgeted income', 'budget month income', 'income budget'], optional: true },
        { aliases: ['budget expenses', 'budget expense', 'budgeted expenses', 'budget month expenses', 'expense budget'], optional: true },
        { aliases: ['budget surplus', 'budgeted surplus', 'budget net', 'budget net cash', 'budget month surplus'], optional: true },
        { aliases: ['dual view mode', 'view mode', 'dual mode', 'accounting view'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.cardRecon,
      columns: [
        { aliases: ['snapshot date', 'date'] },
        { aliases: ['bank'] },
        { aliases: ['card name', 'card'] },
        { aliases: ['actual outstanding', 'outstanding', 'statement balance'] },
        { aliases: ['reconciliation status', 'status'] },
        { aliases: ['variance', 'ledger variance', 'reconciliation variance', 'statement variance', 'card variance', 'balance variance', 'diff', 'difference'], optional: true },
        { aliases: ['ledger variance', 'dynamic variance', 'ledger diff'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.savingsSweep,
      columns: [
        { aliases: ['sweep id', 'id'] },
        { aliases: ['date'] },
        { aliases: ['destination account', 'destination', 'to account'] },
        { aliases: ['amount'] },
        { aliases: ['sweep type', 'type'], optional: true },
        { aliases: ['sweep status', 'status'], optional: true }
      ]
    },
    {
      sheet: PFIS_SHEET_NAMES.holidayCalendar,
      columns: [
        { aliases: ['date', 'holiday date'] },
        { aliases: ['calendar group', 'group', 'holiday group', 'calendar', 'region', 'calendar type'], optional: true },
        { aliases: ['is working day', 'working day', 'is workday', 'workday'], optional: true },
        { aliases: ['description', 'holiday name', 'name', 'notes'], optional: true }
      ]
    }
  ];

  const drift = [];
  const positionalNotes = [];

  expectedSpecs.forEach(spec => {
    const sh = ss.getSheetByName(spec.sheet);
    if (!sh) {
      drift.push('Missing sheet: ' + spec.sheet);
      return;
    }
    const lastCol = sh.getLastColumn();
    if (lastCol < 1) {
      drift.push('Empty header row in sheet: ' + spec.sheet);
      return;
    }
    const headerRow = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    const idx = buildHeaderIndex_(headerRow);
    spec.columns.forEach(colSpec => {
      const matchedCol = findCol_(idx, colSpec.aliases, -1);
      if (matchedCol === -1) {
        if (colSpec.optional) {
          positionalNotes.push(spec.sheet + ' (' + colSpec.aliases[0] + ')');
        } else {
          drift.push(spec.sheet + ' missing required header "' + colSpec.aliases[0] + '"');
        }
      }
    });
  });

  // Verify Config's three side-by-side tables (A1:J1, L1:P1, R1:AC1)
  const cfgSh = ss.getSheetByName(PFIS_SHEET_NAMES.config);
  if (!cfgSh) {
    drift.push('Missing sheet: ' + PFIS_SHEET_NAMES.config);
  } else {
    const cfgRow = cfgSh.getRange(1, 1, 1, Math.max(29, cfgSh.getLastColumn())).getValues()[0];
    const idxRes = buildHeaderIndex_(cfgRow, 0, 9);
    const idxBal = buildHeaderIndex_(cfgRow, 11, 15);
    const idxRec = buildHeaderIndex_(cfgRow, 17, 28);

    if (findCol_(idxRes, ['account', 'account code'], -1) === -1) {
      drift.push('Config Account Resolution (A1:J1) missing "Account"');
    }
    if (findCol_(idxBal, ['live balance', 'current balance', 'balance'], -1) === -1) {
      drift.push('Config Live Balances (L1:P1) missing "Live Balance"');
    }
    if (findCol_(idxRec, ['merchant / commitment', 'commitment', 'merchant/commitment', 'merchant', 'merchant commitment', 'recurring commitment', 'recurring item', 'obligation', 'name', 'description'], -1) === -1) {
      positionalNotes.push('Config Recurring Commitments (R1:AC1)');
    }
  }

  if (positionalNotes.length > 0) {
    console.log('Optional columns using positional fallback: ' + positionalNotes.join(', '));
  }
  if (drift.length > 0) {
    throw new Error('Header alignment drift detected: ' + drift.join('; '));
  }
  return { success: true, verifiedSheets: expectedSpecs.length + 1, positionalNotes: positionalNotes };
}

/**
 * Verifies period string parsing and core PFIS accounting invariants across
 * DateTime, Budget Month, and Income Month view modes.
 */
function verifyParsersAndAccountingInvariants() {
  const periodCases = [
    ['Sep 2026', '2026-09'],
    ['Sept 2026', '2026-09'],
    ['2026-09', '2026-09'],
    ['2026-09-15', '2026-09'],
    ['15/09/2026', '2026-09'],
    [new Date(Date.UTC(2026, 8, 15, 6, 0, 0)), '2026-09']
  ];
  periodCases.forEach(tc => {
    const actual = formatPeriodCell_(tc[0]);
    if (actual !== tc[1]) {
      throw new Error('formatPeriodCell_(' + tc[0] + ') expected "' + tc[1] + '", got "' + actual + '"');
    }
  });

  if (normalizeViewMode_('budget_month') !== 'budget_month' ||
      normalizeViewMode_('income_month') !== 'income_month' ||
      normalizeViewMode_('other') !== 'datetime') {
    throw new Error('normalizeViewMode_ failed.');
  }

  if (computeSignedAmount_('income', 500) !== 500 ||
      computeSignedAmount_('refund', 200) !== 200 ||
      computeSignedAmount_('expense', 300) !== -300) {
    throw new Error('computeSignedAmount_ failed.');
  }

  const syntheticTxns = [
    { period: '2026-10', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: 80000, txnType: 'income', categoryKey: 'income', isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: -10000, txnType: 'expense', categoryKey: 'food & dining', isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: 1500, txnType: 'refund', categoryKey: 'food & dining', isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: -9000, txnType: 'card_payment', categoryKey: 'credit card payments', isCardPayment: true, isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: -20000, txnType: 'transfer', categoryKey: 'transfers', isInternalTransfer: true, isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: -12000, txnType: 'investment', categoryKey: 'investment & savings', isInvestment: true, isExcluded: false },
    { period: '2026-11', budgetMonth: '2026-11', incomeMonth: '2026-11', signedAmount: -99999, txnType: 'expense', categoryKey: 'shopping', isExcluded: true }
  ];

  const dtNov = aggregatePeriodsByMode_(syntheticTxns, ['2026-11'], 'datetime').byPeriod['2026-11'];
  if (dtNov.eligibleIncome !== 0 || dtNov.netConsumption !== 8500 || dtNov.cardSettlements !== 9000 ||
      dtNov.internalTransfers !== 20000 || dtNov.eligibleInvestments !== 12000) {
    throw new Error('DateTime accounting invariant mismatch: ' + JSON.stringify(dtNov));
  }

  const bmNov = aggregatePeriodsByMode_(syntheticTxns, ['2026-11'], 'budget_month').byPeriod['2026-11'];
  if (bmNov.eligibleIncome !== 80000 || bmNov.netConsumption !== 8500 || bmNov.operatingSurplus !== 59500) {
    throw new Error('Budget Month accounting invariant mismatch: ' + JSON.stringify(bmNov));
  }

  return { success: true };
}

/**
 * Verifies session-ticket rejection, Source Log PII isolation, and that the
 * bootstrap payload matches the data contract consumed by Index.html.
 */
function verifySecurityAndPrivacyGuards() {
  let rejected = false;
  try {
    verifyRequestAuth_({ sessionTicket: 'invalid-ticket-' + Utilities.getUuid() });
  } catch (e) {
    rejected = true;
  }
  if (!rejected) {
    throw new Error('verifyRequestAuth_ accepted an invalid session ticket.');
  }

  const ticket = issueSessionTicket_();
  const boot = PFIS_MOBILE_GET_BOOTSTRAP({ sessionTicket: ticket });
  if (!boot || !boot.success || !boot.data) {
    throw new Error('Bootstrap failed during security check.');
  }

  const serialized = JSON.stringify(boot.data.review || {});
  if (serialized.indexOf('"rawBody"') !== -1 || serialized.indexOf('"sender"') !== -1 || serialized.indexOf('"subject"') !== -1) {
    throw new Error('Sensitive Source Log fields detected in bootstrap review payload.');
  }

  // Verify Index.html bootstrap contract across all 3 view modes and tabs
  const d = boot.data;
  const p = d.period;
  ['datetime', 'budget_month', 'income_month'].forEach(mode => {
    const analytics = d.periodAnalytics && d.periodAnalytics[mode] && d.periodAnalytics[mode][p];
    if (!analytics || !analytics.kpis || !analytics.sankey || !analytics.waterfall ||
        !analytics.trends || !analytics.heatmap || !analytics.treemap) {
      throw new Error('Bootstrap missing Index.html analytics contract for viewMode "' + mode + '"');
    }
  });

  if (!d.accounts || !Array.isArray(d.accounts.banksAndWallets) || !Array.isArray(d.accounts.creditCards) ||
      !Array.isArray(d.accounts.cardReconciliation) || !Array.isArray(d.accounts.savingsSweeps)) {
    throw new Error('Bootstrap missing Index.html accounts contract.');
  }

  const expectedReviewBuckets = [
    'source_conflict', 'duplicate_candidate', 'provisional',
    'transaction_review', 'source_parse_failure', 'missing_category', 'data_quality'
  ];
  const groups = d.review && d.review.groups;
  if (!groups || expectedReviewBuckets.some(k => !Array.isArray(groups[k]))) {
    throw new Error('Bootstrap missing Index.html review.groups buckets.');
  }

  if (!Array.isArray(d.archivedItems) || !d.metadata || !Array.isArray(d.metadata.categories) ||
      !Array.isArray(d.metadata.accounts) || !Array.isArray(d.metadata.recurringObligations)) {
    throw new Error('Bootstrap missing Index.html metadata/archivedItems contract.');
  }

  return { success: true };
}

/**
 * Verifies reimbursements exclusion from eligibleIncome, PFIS_MOBILE_RESOLVE_SOURCE,
 * PFIS_MOBILE_UPSERT_RULE, and PFIS_MOBILE_ADD_ACCOUNT_RECORD, cleaning up synthetic rows in finally.
 */
function verifyQueueAccountsAndReimbursements() {
  console.log('Running verifyQueueAccountsAndReimbursements...');
  const ticket = issueSessionTicket_();
  const period = getCurrentPeriodKolkata_();
  const ss = openPfisSpreadsheet_();
  const syntheticSourceId = 'SRC-TEST-' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const reqResolve = 'ver-resolve-' + Utilities.getUuid();
  const reqRule = 'ver-rule-' + Utilities.getUuid();
  const reqRecon = 'ver-recon-' + Utilities.getUuid();
  const reqSweep = 'ver-sweep-' + Utilities.getUuid();
  let ruleId = '';
  let reconId = '';
  let sweepId = '';

  try {
    // 1. Reimbursements exclusion from eligibleIncome
    const reimbTxns = [
      { period: period, budgetMonth: period, incomeMonth: period, signedAmount: 100000, txnType: 'income', categoryKey: 'income', isExcluded: false },
      { period: period, budgetMonth: period, incomeMonth: period, signedAmount: 60000, txnType: 'income', categoryKey: 'reimbursements & allowances', isExcluded: false },
      { period: period, budgetMonth: period, incomeMonth: period, signedAmount: -20000, txnType: 'expense', categoryKey: 'food & dining', isExcluded: false }
    ];
    const agg = aggregatePeriodsByMode_(reimbTxns, [period], 'datetime').byPeriod[period];
    if (agg.eligibleIncome !== 100000 || agg.reimbursements !== 60000 || agg.operatingSurplus !== 80000) {
      throw new Error('Reimbursements exclusion failed: ' + JSON.stringify(agg));
    }

    // 2. PFIS_MOBILE_GET_SOURCE_DETAIL + PFIS_MOBILE_RESOLVE_SOURCE (IGNORE)
    appendSourceLogRow_(ss, {
      sourceId: syntheticSourceId,
      receivedAt: period + '-01T10:00:00+05:30',
      sourceType: 'SMS',
      sourceHash: syntheticSourceId,
      parserVersion: 'TEST_V1',
      parseStatus: 'PARSE_FAILED',
      extractedAmount: 0,
      extractedDate: period + '-01',
      datePrecision: 'ACTUAL_DATETIME',
      accountIdentifier: 'TEST_ACC',
      extractedMerchant: 'OTP Test',
      extractedReferenceNo: '',
      linkedTransactionId: '',
      ingestedAt: period + '-01T10:00:00+05:30',
      archived: 'FALSE',
      notes: 'Synthetic Queue test row',
      requestId: reqResolve,
      batchId: 'BATCH-TEST'
    }, []);

    const srcDetail = PFIS_MOBILE_GET_SOURCE_DETAIL({ sessionTicket: ticket, sourceId: syntheticSourceId });
    if (!srcDetail || !srcDetail.success || srcDetail.data.sourceId !== syntheticSourceId) {
      throw new Error('PFIS_MOBILE_GET_SOURCE_DETAIL failed.');
    }

    const resolveRes = PFIS_MOBILE_RESOLVE_SOURCE({
      sessionTicket: ticket,
      requestId: reqResolve,
      sourceId: syntheticSourceId,
      action: 'IGNORE',
      period: period,
      reason: 'Verification test ignore'
    });
    if (!resolveRes || !resolveRes.success || resolveRes.data.action !== 'IGNORE') {
      throw new Error('PFIS_MOBILE_RESOLVE_SOURCE failed: ' + (resolveRes ? resolveRes.error : 'no response'));
    }

    // 3. PFIS_MOBILE_UPSERT_RULE
    const ruleRes = PFIS_MOBILE_UPSERT_RULE({
      sessionTicket: ticket,
      requestId: reqRule,
      period: period,
      merchantContains: 'VERIFICATION_TEST_MERCHANT',
      category: 'Food & dining',
      merchantOverride: 'Verification Test Merchant',
      isRecurring: false,
      typeOverride: 'expense',
      priority: 50,
      reason: 'Verification rule test'
    });
    if (!ruleRes || !ruleRes.success || !ruleRes.data.ruleId) {
      throw new Error('PFIS_MOBILE_UPSERT_RULE failed: ' + (ruleRes ? ruleRes.error : 'no response'));
    }
    ruleId = ruleRes.data.ruleId;

    // 4. PFIS_MOBILE_ADD_ACCOUNT_RECORD (CARD_RECON & SAVINGS_SWEEP)
    const reconRes = PFIS_MOBILE_ADD_ACCOUNT_RECORD({
      sessionTicket: ticket,
      requestId: reqRecon,
      recordType: 'CARD_RECON',
      period: period,
      snapshotDate: period + '-01',
      bank: 'TEST_BANK',
      cardName: 'TEST_CARD',
      actualOutstanding: 0,
      variance: 0,
      reconciliationStatus: 'MATCHED',
      notes: 'Verification recon snapshot'
    });
    if (!reconRes || !reconRes.success || !reconRes.data.recordId) {
      throw new Error('CARD_RECON failed: ' + (reconRes ? reconRes.error : 'no response'));
    }
    reconId = reconRes.data.recordId;

    const sweepRes = PFIS_MOBILE_ADD_ACCOUNT_RECORD({
      sessionTicket: ticket,
      requestId: reqSweep,
      recordType: 'SAVINGS_SWEEP',
      period: period,
      date: period + '-01',
      sourceAccount: 'TEST_BANK',
      destinationAccount: 'TEST_SWEEP_GOAL',
      amount: 1000,
      sweepType: 'MANUAL_SWEEP',
      sweepStatus: 'COMPLETED',
      notes: 'Verification sweep'
    });
    if (!sweepRes || !sweepRes.success || !sweepRes.data.recordId) {
      throw new Error('SAVINGS_SWEEP failed: ' + (sweepRes ? sweepRes.error : 'no response'));
    }
    sweepId = sweepRes.data.recordId;

    console.log('verifyQueueAccountsAndReimbursements PASSED.');
    return { success: true, ruleId: ruleId, reconId: reconId, sweepId: sweepId };
  } finally {
    const cleanIds = [syntheticSourceId, ruleId, reconId, sweepId].filter(Boolean);
    const deleteByHeaderOrFallback = (sheetName, aliases, fallbackCol, ids) => {
      if (!ids.length) return;
      const sh = ss.getSheetByName(sheetName);
      if (!sh || sh.getLastRow() < 2) return;
      const vals = sh.getDataRange().getValues();
      const idx = buildHeaderIndex_(vals[0]);
      const targetCol = findCol_(idx, aliases, fallbackCol, vals[0].length);
      if (targetCol === -1) return;
      for (let r = vals.length - 1; r >= 1; r--) {
        if (ids.indexOf(String(vals[r][targetCol] || '').trim()) !== -1) {
          sh.deleteRow(r + 1);
        }
      }
    };

    try {
      deleteByHeaderOrFallback(PFIS_SHEET_NAMES.sources, ['source id', 'id'], 0, [syntheticSourceId]);
      deleteByHeaderOrFallback(PFIS_SHEET_NAMES.rules, ['rule id', 'id'], 13, [ruleId]);
      deleteByHeaderOrFallback(PFIS_SHEET_NAMES.cardRecon, ['recon id', 'reconciliation id', 'snapshot id', 'id'], 0, [reconId]);
      deleteByHeaderOrFallback(PFIS_SHEET_NAMES.savingsSweep, ['sweep id', 'id'], 0, [sweepId]);
      deleteByHeaderOrFallback(PFIS_SHEET_NAMES.changeLog, ['transaction id', 'txn id'], 1, cleanIds);
    } catch (cleanupErr) {
      console.warn('Cleanup warning in verifyQueueAccountsAndReimbursements: ' + cleanupErr.message);
    }
  }
}
