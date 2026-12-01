/**
 * PFIS Transaction Engine v1.0.0 — bounded preflight / regression harness
 *
 * INSTALLATION
 * 1. Replace the contents of the existing preflight file in the SAME Apps Script project as the transaction engine.
 * 2. Save the project.
 * 3. Run PFIS_RUN_ALL_PREFLIGHT_TESTS manually from the Apps Script editor.
 * 4. Review the execution log and the returned JSON report.
 *
 * SAFETY
 * - The configured SPREADSHEET_ID is checked READ-ONLY for required sheet/header layout.
 * - All write/integration tests run against a temporary synthetic spreadsheet.
 * - The production SPREADSHEET_ID property is never changed.
 * - The temporary spreadsheet is trashed in finally{}; if execution is forcibly terminated,
 *   find the file with the prefix PFIS_AUTOTEST_TEMP and trash it manually.
 * - No live transaction, source, or change-log row is inserted/updated/deleted.
 *
 * TIMEOUT CONTROL
 * - The suite is deliberately small and does not scan the full live ledger.
 * - The test budget is 120 seconds; it stops starting new test cases at 105 seconds,
 *   leaving time for cleanup and report output under the common 6-minute editor limit.
 * - A single engine call cannot be interrupted mid-call by Apps Script; the staging
 *   workbook is kept tiny so each call remains bounded.
 */

var PFIS_PREFLIGHT_MAX_RUNTIME_MS = 120000;
var PFIS_PREFLIGHT_CLEANUP_RESERVE_MS = 15000;
var PFIS_PREFLIGHT_TEMP_PREFIX = 'PFIS_AUTOTEST_TEMP_DO_NOT_USE_';

function PFIS_RUN_ALL_PREFLIGHT_TESTS() {
  var startedAt = Date.now();
  var report = {
    suite: 'PFIS Transaction Engine v1.0.0 preflight',
    startedAt: new Date(startedAt).toISOString(),
    maxRuntimeMs: PFIS_PREFLIGHT_MAX_RUNTIME_MS,
    productionSpreadsheet: { status: 'NOT_CHECKED' },
    syntheticIntegration: { status: 'NOT_STARTED' },
    tests: [],
    cleanup: { attempted: false, success: false },
    stoppedEarly: false
  };

  var originalOverride = pfisString(PFIS_RUNTIME_SPREADSHEET_OVERRIDE_ID);
  var tempSpreadsheetId = '';
  var tempSpreadsheetName = '';

  try {
    // Read-only production preflight: only tab names, row/column counts and first-row headers.
    var configuredSpreadsheetId = pfisString(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'));
    if (!configuredSpreadsheetId) {
      report.productionSpreadsheet = {
        status: 'BLOCKED',
        message: 'SPREADSHEET_ID is not set. Synthetic tests can still run, but the configured workbook cannot be checked.'
      };
    } else {
      PFIS_RUNTIME_SPREADSHEET_OVERRIDE_ID = '';
      pfisPreflightResetEngineCaches_();
      try {
        var liveSchema = pfisCheckWorkbookStructure();
        report.productionSpreadsheet = {
          status: liveSchema.success ? 'SCHEMA_OK_READ_ONLY' : 'SCHEMA_ERRORS',
          spreadsheetId: configuredSpreadsheetId,
          checks: liveSchema.checks,
          message: 'Read-only header/layout check only; no live transaction rows were modified.'
        };
        pfisPreflightRecord_(report, 'Configured workbook schema (read-only)', !!liveSchema.success,
          liveSchema.success ? 'Required core tabs and positional headers were detected.' : 'One or more required core tabs/headers are invalid.', 0);
      } catch (liveError) {
        report.productionSpreadsheet = {
          status: 'ERROR', spreadsheetId: configuredSpreadsheetId,
          message: String(liveError && liveError.message ? liveError.message : liveError)
        };
        pfisPreflightRecord_(report, 'Configured workbook schema (read-only)', false, report.productionSpreadsheet.message, 0);
      }
    }

    // Pure logic tests do not access or mutate any spreadsheet.
    pfisPreflightRunCase_(report, 'Required card-payment event matcher functions are present', function () {
      pfisPreflightAssert_(typeof pfisFindCardPaymentEventMatch === 'function',
        'pfisFindCardPaymentEventMatch is missing from the transaction engine.');
      pfisPreflightAssert_(typeof pfisGetPaymentIssuerKey === 'function',
        'pfisGetPaymentIssuerKey is missing from the transaction engine.');
      pfisPreflightAssert_(typeof pfisLinkPaymentEventSource === 'function',
        'pfisLinkPaymentEventSource is missing from the transaction engine.');
      return 'Card-payment event matcher, issuer resolver and source-link handler are all defined';
    }, startedAt);

    pfisPreflightRunCase_(report, 'PFIS release identifiers remain v1.0.0', function () {
      pfisPreflightAssert_(ENGINE_VERSION === 'v1.0.0', 'Engine version must be v1.0.0.');
      pfisPreflightAssert_(SCHEMA_VERSION === 'v1.0.0', 'Physical workbook schema must remain v1.0.0.');
      pfisPreflightAssert_(PARSER_VERSION === 'v1.0.0', 'Parser version must be v1.0.0.');
      return 'Engine/parser/schema v1.0.0';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Evidence reclassification is allowed through the POST router', function () {
      var routeSource = pfisRouteRequest.toString();
      pfisPreflightAssert_(/const writeActions = \[[^\]]*['"]reclassifyfromevidence['"][^\]]*\]/.test(routeSource),
        'reclassifyfromevidence must be included in the router write allowlist.');
      pfisPreflightAssert_(routeSource.indexOf("action === 'reclassifyfromevidence'") >= 0,
        'reclassifyfromevidence must be dispatched to the evidence reclassification handler.');
      return 'The authenticated write router allows and dispatches reclassifyfromevidence';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Legacy duplicate reason parser requires an explicit surviving Transaction ID', function () {
      pfisPreflightAssert_(pfisGetDuplicateTargetFromReason_('Rejected as duplicate of #202610-156') === '202610-156',
        'Legacy "duplicate of #ID" reason was not parsed.');
      pfisPreflightAssert_(pfisGetDuplicateTargetFromReason_('confirmed_duplicate_of:202610-156 | human reason') === '202610-156',
        'Legacy confirmed_duplicate_of marker was not parsed.');
      pfisPreflightAssert_(pfisGetDuplicateTargetFromReason_('Marked duplicate; survivor not recorded') === '',
        'Missing survivor ID must remain blocked, not be guessed.');
      return 'Only an explicit surviving Transaction ID can make a legacy duplicate eligible for migration';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Currency and comma amount parsing', function () {
      pfisPreflightAssert_(pfisParseAmount('₹15,250.00', false) === 15250, '₹15,250.00 did not parse to 15250.');
      return '₹15,250.00 -> 15250';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Negative amount parsing', function () {
      pfisPreflightAssert_(pfisParseAmount('-125.50', false) === -125.5, 'Negative signed amount was not preserved.');
      return '-125.50 -> -125.5';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Required ingestion helpers are defined', function () {
      var missing = [];
      if (typeof pfisFindSourceByHash !== 'function') missing.push('pfisFindSourceByHash');
      if (typeof pfisGetSourceCache !== 'function') missing.push('pfisGetSourceCache');
      if (typeof pfisBuildSourceIndex !== 'function') missing.push('pfisBuildSourceIndex');
      if (typeof pfisInvalidateSourceCache !== 'function') missing.push('pfisInvalidateSourceCache');
      if (typeof pfisAppendTransaction !== 'function') missing.push('pfisAppendTransaction');
      if (typeof pfisAppendSourceRow !== 'function') missing.push('pfisAppendSourceRow');
      if (typeof pfisFinalizeSource !== 'function') missing.push('pfisFinalizeSource');
      if (typeof pfisAppendChangeOnce !== 'function') missing.push('pfisAppendChangeOnce');
      if (typeof pfisAppendChangeOnceInternal !== 'function') missing.push('pfisAppendChangeOnceInternal');
      if (typeof pfisAppendChangeOnceBatch !== 'function') missing.push('pfisAppendChangeOnceBatch');
      if (typeof pfisLogUnhandledRequestError !== 'function') missing.push('pfisLogUnhandledRequestError');
      if (typeof pfisBuildMerchantCategoryFallback_ !== 'function') missing.push('pfisBuildMerchantCategoryFallback_');
      if (typeof pfisSetCategoryFallbackMarker_ !== 'function') missing.push('pfisSetCategoryFallbackMarker_');
      if (typeof pfisIsDefaultCategoryFallback_ !== 'function') missing.push('pfisIsDefaultCategoryFallback_');
      if (typeof pfisArchiveRejectedTransaction !== 'function') missing.push('pfisArchiveRejectedTransaction');
      if (typeof pfisMerchantPatternMatches_ !== 'function') missing.push('pfisMerchantPatternMatches_');
      if (typeof pfisReclassifyTransactionFromEvidence !== 'function') missing.push('pfisReclassifyTransactionFromEvidence');
      if (typeof PFIS_PREVIEW_LEGACY_DUPLICATE_ARCHIVE_MIGRATION !== 'function') missing.push('PFIS_PREVIEW_LEGACY_DUPLICATE_ARCHIVE_MIGRATION');
      if (typeof PFIS_APPLY_LEGACY_DUPLICATE_ARCHIVE_MIGRATION !== 'function') missing.push('PFIS_APPLY_LEGACY_DUPLICATE_ARCHIVE_MIGRATION');
      pfisPreflightAssert_(missing.length === 0, 'Missing runtime functions: ' + missing.join(', '));
      return 'All required ingestion/cache/audit/category-fallback/reclassification/migration helpers are defined';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Axis Shortcut payload tolerates one leading blank pipe field', function () {
      var input = ' | 2026-10-18 10:16:36 | -150.00 | Axis | Savings Account | UPI | transfer | DEMO PERSON | DEMO PERSON | DEMO-UTR-0001 | NA';
      var parsed = pfisParseTxnString(input);
      pfisPreflightAssert_(!!parsed, 'Valid Axis payload with a single leading blank was rejected.');
      pfisPreflightAssert_(Utilities.formatDate(parsed.datetime, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss') === '2026-10-18 10:16:36', 'Transaction timestamp changed.');
      pfisPreflightAssert_(parsed.amount === -150, 'Signed amount did not remain -150.');
      pfisPreflightAssert_(parsed.bank === 'Axis', 'Bank field shifted.');
      pfisPreflightAssert_(parsed.accountType === 'Savings Account', 'Account Type field shifted.');
      pfisPreflightAssert_(parsed.instrument === 'UPI', 'Instrument field shifted.');
      pfisPreflightAssert_(parsed.type === 'transfer', 'Transaction Type field shifted.');
      pfisPreflightAssert_(parsed.merchant === 'DEMO PERSON' && parsed.counterparty === 'DEMO PERSON', 'Merchant/counterparty fields shifted.');
      pfisPreflightAssert_(parsed.refNo === 'DEMO-UTR-0001', 'Reference field shifted.');
      pfisPreflightAssert_(parsed.balanceAfter === '', 'NA balance should be treated as absent, not numeric.');
      return 'Parsed all 10 fields correctly; NA balance normalized to blank';
    }, startedAt);

    pfisPreflightRunCase_(report, '12-field parser preserves explicit account alias and timestamp basis', function () {
      var input = '2026-10-31 10:42:13|-37800.00|SBI Card|Credit Card|SBI_CASHBACK_CC|Credit Card|expense|FROOTLEHFZ|FROOTLEHFZ|NA|NA|RECEIVED_TIME_FALLBACK';
      var parsed = pfisParseTxnString(input);
      pfisPreflightAssert_(!!parsed, 'Valid 12-field transaction payload was rejected.');
      pfisPreflightAssert_(parsed.accountAlias === 'SBI_CASHBACK_CC', 'Account alias was lost or shifted.');
      pfisPreflightAssert_(parsed.instrument === 'Credit Card' && parsed.type === 'expense', 'Instrument/type fields shifted.');
      pfisPreflightAssert_(parsed.merchant === 'FROOTLEHFZ' && parsed.counterparty === 'FROOTLEHFZ', 'Merchant/counterparty fields shifted.');
      pfisPreflightAssert_(parsed.datetimeBasis === 'RECEIVED_TIME_FALLBACK', 'Timestamp provenance was not retained.');
      return 'All 12 fields mapped, including SBI_CASHBACK_CC and received-time provenance';
    }, startedAt);

    pfisPreflightRunCase_(report, 'NA account alias remains blank and cannot influence Config resolution', function () {
      var parsed = pfisParseTxnString('2026-10-31 10:42:13|-100.00|SBI Card|Credit Card|NA|Credit Card|expense|FROOTLEHFZ|FROOTLEHFZ|NA|NA|TRANSACTION_TIME');
      pfisPreflightAssert_(!!parsed, 'A valid transaction with an unknown account alias was rejected.');
      pfisPreflightAssert_(parsed.accountAlias === '', 'NA was retained as a literal account alias.');
      return 'NA account_alias normalizes to blank rather than acting as an identity token';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Received timestamp supplies a disclosed clock fallback without changing transaction date', function () {
      var parsed = pfisParseTxnString('2026-10-31 10:42:13|-37800.00|SBI Card|Credit Card|SBI_CASHBACK_CC|Credit Card|expense|FROOTLEHFZ|FROOTLEHFZ|NA|NA|RECEIVED_TIME_FALLBACK');
      var raw = 'Rs.37,800 spent on your SBI_CASHBACK_CC at FROOTLEHFZ on 31/10/26.';
      pfisNormalizeSourceDatePrecision(parsed, raw, { receivedAt: '2026-10-31T10:42:13+05:30' });
      var formatted = Utilities.formatDate(parsed.datetime, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
      pfisPreflightAssert_(formatted === '2026-10-31 10:42:13', 'Received-time fallback changed unexpectedly: ' + formatted);
      pfisPreflightAssert_(parsed.datePrecision === 'RECEIVED_TIME_FALLBACK', 'Fallback precision was not retained.');
      pfisPreflightAssert_(!pfisIsPrecision(parsed.datePrecision), 'Fallback time must not qualify as exact transaction time for duplicate matching.');
      return formatted + ' using RECEIVED_TIME_FALLBACK; excluded from exact-time duplicate matching';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Capture timestamp is the fallback only when source receipt time is unavailable', function () {
      var parsed = pfisParseTxnString('2026-10-31 15:16:58|-37800.00|SBI Card|Credit Card|SBI_CASHBACK_CC|Credit Card|expense|FROOTLEHFZ|FROOTLEHFZ|NA|NA|CAPTURED_TIME_FALLBACK');
      var raw = 'Rs.37,800 spent on your SBI_CASHBACK_CC at FROOTLEHFZ on 31/10/26.';
      pfisNormalizeSourceDatePrecision(parsed, raw, { capturedAt: '2026-10-31T15:16:58+05:30' });
      pfisPreflightAssert_(Utilities.formatDate(parsed.datetime, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss') === '2026-10-31 15:16:58',
        'Capture timestamp fallback was not applied.');
      pfisPreflightAssert_(parsed.datePrecision === 'CAPTURED_TIME_FALLBACK', 'Capture fallback basis was not retained.');
      pfisPreflightAssert_(!pfisIsPrecision(parsed.datePrecision), 'Capture fallback must not qualify as exact transaction time.');
      return 'CAPTURED_TIME_FALLBACK is applied and marked imprecise';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Explicit account alias resolves symbolic Config account/card mapping', function () {
      var previousConfigCache = PFIS_RUNTIME_CONFIG_CACHE;
      try {
        PFIS_RUNTIME_CONFIG_CACHE = [{
          bank: 'SBI Card', accountType: 'Credit Card', accountCardSuffix: 'SBI_CASHBACK_CC',
          merchantContains: '', account: 'SBI_CASHBACK_CC', cardName: 'SBI Cashback',
          instrument: 'Credit Card', isInternal: false, priority: 10, textPattern: ''
        }];
        var parsed = {
          bank: 'SBI Card', accountType: 'Credit Card', instrument: 'Credit Card',
          merchant: 'FROOTLEHFZ', accountAlias: 'SBI_CASHBACK_CC'
        };
        var resolved = pfisResolveConfig(parsed, 'Rs.37,800 spent at FROOTLEHFZ.');
        pfisPreflightAssert_(resolved.account === 'SBI_CASHBACK_CC', 'Explicit account alias did not resolve the configured account.');
        pfisPreflightAssert_(resolved.cardName === 'SBI Cashback', 'Configured friendly card name was not resolved.');
      } finally {
        PFIS_RUNTIME_CONFIG_CACHE = previousConfigCache;
      }
      return 'AI-extracted account alias resolves its matching Config row and canonical friendly card label';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Explicit SBI account identity overrides conflicting legacy Rule account override', function () {
      var previousConfigCache = PFIS_RUNTIME_CONFIG_CACHE;
      try {
        PFIS_RUNTIME_CONFIG_CACHE = [{
          bank: 'SBI', accountType: 'Savings Account', accountCardSuffix: '',
          merchantContains: '', account: 'SBI_SAVINGS', cardName: 'SBI Saving Account',
          instrument: 'Net Banking', isInternal: false, priority: 3, textPattern: ''
        }];
        var parsed = {
          bank: 'SBI', accountType: 'Savings Account', instrument: 'Auto Debit',
          merchant: 'SIP Investment', accountAlias: ''
        };
        var config = pfisResolveConfig(parsed,
          'SBI Ac SBI_SAVINGS debited for SI Fund Transfer of Rs.14,750.00 to Sarada Ac X9805.');
        var resolvedAccount = pfisResolveCanonicalAccount({ accountOverride: 'AXIS_SAVINGS' }, config);
        pfisPreflightAssert_(config.account === 'SBI_SAVINGS' && config.identityEvidence === true,
          'Source account identity did not resolve to SBI_SAVINGS: ' + JSON.stringify(config));
        pfisPreflightAssert_(resolvedAccount === 'SBI_SAVINGS',
          'Legacy Rule override incorrectly won over the explicit SBI account identity.');
        return 'Explicit SBI_SAVINGS source identity wins over stale AXIS_SAVINGS Rule override';
      } finally {
        PFIS_RUNTIME_CONFIG_CACHE = previousConfigCache;
      }
    }, startedAt);

    pfisPreflightRunCase_(report, 'Date-only cross-channel matching uses amount, day, account and beneficiary', function () {
      var previousConfigCache = PFIS_RUNTIME_CONFIG_CACHE;
      try {
        PFIS_RUNTIME_CONFIG_CACHE = [{
          bank: 'SBI', accountType: 'Savings Account', accountCardSuffix: '',
          merchantContains: '', account: 'SBI_SAVINGS', cardName: 'SBI Saving Account',
          instrument: 'Net Banking', isInternal: false, priority: 3, textPattern: ''
        }];
        var day = pfisCreateIndiaDate(2026, 11, 1, 12, 0, 0);
        var existing = {
          transactionId: '202611-002', amount: -15250, bank: 'SBI',
          accountType: 'Savings Account', account: 'AXIS_SAVINGS',
          merchant: 'SIP Investment', counterparty: 'Susil', refNo: 807746862
        };
        var existingSource = {
          sourceType: 'EMAIL', datePrecision: 'DATE_ONLY', extractedDate: day,
          accountIdentifier: '', extractedReferenceNo: 807746862,
          rawBody: 'SBI Ac SBI_SAVINGS debited for SI Fund Transfer of Rs.15250.00 to Susil Ac X4288.'
        };
        var incoming = {
          amount: -15250, bank: 'SBI', accountType: 'Savings Account',
          account: 'SBI_SAVINGS', merchant: 'SUSIL KUMARPAN',
          counterparty: 'SUSIL KUMARPAN', refNo: '', datetime: day,
          datePrecision: 'DATE_ONLY',
          rawEvidence: 'Your A/C SBI_SAVINGS Debited INR 15250.00 on 01/11/26 -Transferred to Mr. SUSIL KUMARPAN.'
        };
        var matched = pfisAssessCrossCandidate(existing, existingSource, incoming, incoming.merchant);
        pfisPreflightAssert_(matched.kind === 'MATCH' && matched.dateOnlyMatch === true,
          'Strong date-only match did not resolve: ' + JSON.stringify(matched));
        var differentParty = Object.assign({}, incoming, {
          merchant: 'DIFFERENT BENEFICIARY', counterparty: 'DIFFERENT BENEFICIARY'
        });
        var notMatched = pfisAssessCrossCandidate(existing, existingSource, differentParty, differentParty.merchant);
        pfisPreflightAssert_(notMatched.kind === 'NO_MATCH',
          'Amount/date alone incorrectly matched a different beneficiary: ' + JSON.stringify(notMatched));
        var wrongAccount = Object.assign({}, incoming, {
          rawEvidence: 'Your A/C AXIS_SAVINGS Debited INR 15250.00 on 01/11/26 -Transferred to Mr. SUSIL KUMARPAN.'
        });
        var conflict = pfisAssessCrossCandidate(existing, existingSource, wrongAccount, wrongAccount.merchant);
        pfisPreflightAssert_(conflict.kind === 'CONFLICT',
          'A conflicting explicit account identity was not blocked: ' + JSON.stringify(conflict));
        var noAccount = Object.assign({}, incoming, {
          account: 'SBI_SAVINGS',
          rawEvidence: 'SBI debit INR 15250 on 01/11/26 transferred to Mr. SUSIL KUMARPAN.'
        });
        var insufficientIdentity = pfisAssessCrossCandidate(existing, existingSource, noAccount, noAccount.merchant);
        pfisPreflightAssert_(insufficientIdentity.kind === 'NO_MATCH',
          'Date/amount/party alone matched without account identity: ' + JSON.stringify(insufficientIdentity));
        return 'Same-day same-amount beneficiary/account evidence links; different beneficiary, conflicting account and missing account identity are blocked';
      } finally {
        PFIS_RUNTIME_CONFIG_CACHE = previousConfigCache;
      }
    }, startedAt);

    pfisPreflightRunCase_(report, 'Same-channel date-only duplicate is suppressed without a second ledger transaction', function () {
      var previousConfigCache = PFIS_RUNTIME_CONFIG_CACHE;
      var previousTxCache = PFIS_RUNTIME_TRANSACTION_CACHE;
      var previousSourceCache = PFIS_RUNTIME_SOURCE_CACHE;
      try {
        PFIS_RUNTIME_CONFIG_CACHE = [{
          bank: 'SBI', accountType: 'Savings Account', accountCardSuffix: '',
          merchantContains: '', account: 'SBI_SAVINGS', cardName: 'SBI Saving Account',
          instrument: 'Net Banking', isInternal: false, priority: 3, textPattern: ''
        }];
        var day = pfisCreateIndiaDate(2026, 11, 1, 12, 0, 0);
        var existing = {
          transactionId: '202611-001', dateTime: day, amount: -14750,
          bank: 'SBI', accountType: 'Savings Account', account: 'AXIS_SAVINGS',
          merchant: 'SIP Investment', counterparty: 'Sarada', refNo: 807793332,
          validationFlag: 'VALID'
        };
        var source = {
          sourceId: 'SRC-202611-001', sourceType: 'SMS', datePrecision: 'DATE_ONLY',
          extractedDate: day, extractedReferenceNo: 807793332,
          accountIdentifier: '', rawBody: 'SBI Ac SBI_SAVINGS debited for SI Fund Transfer to Sarada Ac X9805.'
        };
        PFIS_RUNTIME_TRANSACTION_CACHE = [existing];
        PFIS_RUNTIME_SOURCE_CACHE = { byTransaction: { '202611-001': [source] } };
        var incoming = {
          amount: -14750, bank: 'SBI', accountType: 'Savings Account',
          account: 'SBI_SAVINGS', merchant: 'SARADA KUMARI A',
          counterparty: 'SARADA KUMARI A', refNo: '',
          datetime: day, datePrecision: 'DATE_ONLY',
          accountIdentifier: '', rawEvidence: 'Your A/C SBI_SAVINGS Debited INR 14750 on 01/11/26 -Transferred to Mrs. SARADA KUMARI A.'
        };
        var duplicate = pfisFindSameChannelDuplicate(incoming, 'SMS', incoming.merchant);
        pfisPreflightAssert_(duplicate && duplicate.transactionId === '202611-001' &&
          duplicate.dateOnlyMatch === true && duplicate.exactDateTime === false,
          'Same-channel date-only duplicate was not detected safely: ' + JSON.stringify(duplicate));
        return 'Different SMS body wording and missing clock still link to the canonical event when amount/day/account/beneficiary agree';
      } finally {
        PFIS_RUNTIME_CONFIG_CACHE = previousConfigCache;
        PFIS_RUNTIME_TRANSACTION_CACHE = previousTxCache;
        PFIS_RUNTIME_SOURCE_CACHE = previousSourceCache;
      }
    }, startedAt);

    pfisPreflightRunCase_(report, 'Multiple distinct same-channel source alerts can verify a uniquely reconciled event', function () {
      var previousSourceCache = PFIS_RUNTIME_SOURCE_CACHE;
      try {
        PFIS_RUNTIME_SOURCE_CACHE = { allByTransaction: { 'PFIS-VERIFY-SAME-CHANNEL': [
          { sourceId: 'SRC-VERIFY-1', sourceHash: 'HASH-VERIFY-1', sourceType: 'SMS', parseStatus: 'ACCEPTED' },
          { sourceId: 'SRC-VERIFY-2', sourceHash: 'HASH-VERIFY-2', sourceType: 'SMS', parseStatus: 'DUPLICATE_SUPPRESSED' }
        ] } };
        var result = pfisGetVerificationState('PFIS-VERIFY-SAME-CHANNEL', 'VALID');
        pfisPreflightAssert_(result.status === 'VERIFIED' && result.sourceCount === 2 &&
          result.sourceTypes.length === 1 && result.sourceTypes[0] === 'SMS',
          'Independent same-channel source evidence did not verify: ' + JSON.stringify(result));
        return 'Two distinct same-channel alert hashes verify a transaction after a strong date-only event match';
      } finally {
        PFIS_RUNTIME_SOURCE_CACHE = previousSourceCache;
      }
    }, startedAt);

    pfisPreflightRunCase_(report, 'Parser still rejects shifted or unexplained extra fields', function () {
      var malformed = '2026-10-18 10:16:36|-150.00|Axis||Savings Account|UPI|transfer|DEMO PERSON|DEMO PERSON|DEMO-UTR-0001|NA';
      pfisPreflightAssert_(pfisParseTxnString(malformed) === null, 'Parser guessed the meaning of a shifted 11-field payload.');
      return 'An extra field that is not the supported leading-empty-field case remains rejected';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Server errors show the spreadsheet audit status in the UI text', function () {
      var display = pfisBuildDisplayText({
        success: false, error: 'SERVER_ERROR', message: 'Simulated server error',
        requestId: 'PFIS-TEST-LOG-DISPLAY', errorLoggedToSheet: true,
        sourceLogLogged: true, changeLogLogged: true
      });
      pfisPreflightAssert_(display.indexOf('Recorded in Source Log and Change Log') >= 0,
        'UI display did not disclose that diagnostics were sheet-logged: ' + display);
      return 'UI reports Source Log and Change Log when error diagnostics were persisted';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Indian DD/MM/YYYY date parsing', function () {
      var d = pfisParseDateValue('01/10/2026 00:30:00');
      pfisPreflightAssert_(!!d, 'Indian date string was rejected.');
      var formatted = Utilities.formatDate(d, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
      pfisPreflightAssert_(formatted === '2026-10-01 00:30:00', 'Parsed timestamp shifted: ' + formatted);
      return formatted + ' IST';
    }, startedAt);

    pfisPreflightRunCase_(report, 'ISO date-only payload preserves DATE_ONLY precision', function () {
      var parsed = pfisParseTxnString('2026-10-01|-125.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRDATEONLY123|NA');
      pfisPreflightAssert_(!!parsed, 'ISO date-only txnString was rejected.');
      pfisPreflightAssert_(parsed.datePrecision === 'DATE_ONLY', 'Date-only precision was not preserved.');
      pfisPreflightAssert_(Utilities.formatDate(parsed.datetime, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss') === '2026-10-01 00:00:00',
        'Date-only date did not resolve to start of the correct IST calendar date.');
      return 'yyyy-MM-dd accepted and marked DATE_ONLY; zero time is internal storage only, not source precision';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Midnight timestamps are downgraded when raw source has no clock time', function () {
      var dateOnly = { datetime: pfisCreateIndiaDate(2026, 10, 30, 0, 0, 0), datePrecision: 'DATETIME' };
      pfisNormalizeSourceDatePrecision(dateOnly, 'Transaction date 30-10-2026');
      pfisPreflightAssert_(dateOnly.datePrecision === 'DATE_ONLY', 'A synthetic midnight was retained as DATETIME.');
      var actualTime = { datetime: pfisCreateIndiaDate(2026, 10, 30, 6, 45, 43), datePrecision: 'DATETIME' };
      pfisNormalizeSourceDatePrecision(actualTime, 'Date & Time: 30-10-26, 06:45:43 IST');
      pfisPreflightAssert_(actualTime.datePrecision === 'DATETIME', 'An explicit source clock time was downgraded.');
      return 'No-clock midnight => DATE_ONLY; real source clock time remains DATETIME';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Invalid calendar date rejection', function () {
      pfisPreflightAssert_(pfisParseInputDate('31/02/2026 10:00:00') === null, '31 February should be rejected.');
      return 'Invalid date rejected';
    }, startedAt);

    pfisPreflightRunCase_(report, 'ISO timestamp without zone uses IST', function () {
      var d = pfisParseDateValue('2026-10-01 09:00:00');
      pfisPreflightAssert_(!!d, 'ISO-style timestamp was rejected.');
      var formatted = Utilities.formatDate(d, PFIS_TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
      pfisPreflightAssert_(formatted === '2026-10-01 09:00:00', 'Timezone handling differed: ' + formatted);
      return formatted + ' IST';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Rules match-type normalization', function () {
      pfisPreflightAssert_(pfisNormalizeRuleMatchType('AMOUNT+MERCHANT') === 'AMOUNTMERCHANT', 'AMOUNT+MERCHANT was not normalized.');
      return 'AMOUNT+MERCHANT -> AMOUNTMERCHANT';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Unicode whitespace sanitization', function () {
      var clean = pfisSanitizeRawText('Axis\u00A0Bank\u200B  debit\nalert', false);
      pfisPreflightAssert_(clean.indexOf('\u00A0') < 0 && clean.indexOf('\u200B') < 0, 'Unicode whitespace remains.');
      pfisPreflightAssert_(clean === 'Axis Bank debit alert', 'Unexpected normalized text: ' + clean);
      return clean;
    }, startedAt);

    pfisPreflightRunCase_(report, 'Bank and account-suffix normalization', function () {
      pfisPreflightAssert_(pfisNormalizeBank('Axis Bank') === 'axis', 'Axis Bank normalization failed.');
      pfisPreflightAssert_(pfisNormalizeAccountIdentifier('XXXX1234') === 'suffix:1234', 'Masked account suffix normalization failed.');
      return 'Axis Bank -> axis; XXXX1234 -> suffix:1234';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Auto Purpose requires explicit permission, not recurrence', function () {
      var recurringWithoutPermission = pfisGetTrustedPurposeFromRule({
        isRecurring: true, autoPurpose: false, notes: 'Monthly home loan EMI'
      }, 'Bank');
      pfisPreflightAssert_(recurringWithoutPermission === '',
        'Is Recurring must not independently authorize purpose autofill.');
      var explicitlyTrusted = pfisGetTrustedPurposeFromRule({
        isRecurring: false, autoPurpose: true, notes: 'Example recurring payment'
      }, 'EXAMPLEMERCHANTEXAMPLEMERCHANT');
      pfisPreflightAssert_(explicitlyTrusted === 'Example recurring payment',
        'Auto Purpose=TRUE should authorize a meaningful trusted purpose.');
      var placeholder = pfisGetTrustedPurposeFromRule({
        isRecurring: true, autoPurpose: true, notes: 'Done for Oct-26'
      }, 'Bank');
      pfisPreflightAssert_(placeholder === '', 'Generic month template must not count as purpose.');
      return 'Only Auto Purpose=TRUE plus meaningful purpose allows autofill; recurrence alone does not';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Amount rule with blank override requires merchant evidence', function () {
      var rule = { merchantOverride: '', merchantContains: 'Test Merchant' };
      var parsed = { merchant: 'Test Merchant', counterparty: '', instrument: 'UPI' };
      pfisPreflightAssert_(pfisAmountRuleHasEvidence(rule, parsed, 'Paid at Test Merchant'), 'Configured merchant evidence should qualify.');
      return 'Blank override accepted when configured merchant evidence exists';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Amount rule rejects unrelated evidence', function () {
      var rule = { merchantOverride: '', merchantContains: 'Skyline Apartments' };
      var parsed = { merchant: 'Corner Store', counterparty: '', instrument: 'UPI' };
      pfisPreflightAssert_(!pfisAmountRuleHasEvidence(rule, parsed, 'Paid at Corner Store'), 'Unrelated merchant evidence was accepted.');
      return 'Unrelated evidence rejected';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Period boundary is midnight IST', function () {
      var bounds = pfisGetPeriodBounds('this_month');
      pfisPreflightAssert_(!!bounds.start && !!bounds.endExclusive, 'Month bounds are missing.');
      var startText = Utilities.formatDate(bounds.start, PFIS_TIME_ZONE, 'dd HH:mm:ss');
      pfisPreflightAssert_(startText === '01 00:00:00', 'Month start is not 1st at midnight IST: ' + startText);
      pfisPreflightAssert_(bounds.endExclusive.getTime() > bounds.start.getTime(), 'Month end is not after start.');
      return 'Month begins on day 01 at 00:00:00 IST';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Same calendar day accepts Date and DD/MM/YYYY string', function () {
      var dateObj = pfisCreateIndiaDate(2026, 10, 1, 23, 50, 0);
      pfisPreflightAssert_(pfisSameCalendarDay(dateObj, '01/10/2026 00:05:00'), 'Same IST day was not detected.');
      pfisPreflightAssert_(!pfisSameCalendarDay(dateObj, '02/10/2026 00:05:00'), 'Different IST day was treated as same.');
      return 'Mixed Date/string values compare by IST calendar day';
    }, startedAt);

    // Create a disposable synthetic workbook; every integration write goes here.
    pfisPreflightCheckBudget_(startedAt);
    tempSpreadsheetName = PFIS_PREFLIGHT_TEMP_PREFIX + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd_HHmmss') + '_' + Utilities.getUuid().slice(0, 6);
    var testSpreadsheet = SpreadsheetApp.create(tempSpreadsheetName);
    tempSpreadsheetId = testSpreadsheet.getId();
    report.syntheticIntegration.spreadsheetName = tempSpreadsheetName;
    report.syntheticIntegration.spreadsheetId = tempSpreadsheetId;
    pfisPreflightSetupWorkbook_(testSpreadsheet);

    PFIS_RUNTIME_SPREADSHEET_OVERRIDE_ID = tempSpreadsheetId;
    pfisPreflightResetEngineCaches_();
    report.syntheticIntegration.status = 'RUNNING_ON_DISPOSABLE_WORKBOOK';

    pfisPreflightRunCase_(report, 'Synthetic workbook schema', function () {
      var schema = pfisCheckWorkbookStructure();
      pfisPreflightAssert_(schema.success, JSON.stringify(schema.checks));
      return 'All six required tabs and expected header positions are present';
    }, startedAt);

    var txSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.transactions);
    var sourceSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.sources);
    var rulesSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.rules);
    var archiveSheet = testSpreadsheet.getSheetByName('Rejected & Archive Log');
    var holidaySheet = testSpreadsheet.getSheetByName(PFIS_HOLIDAY_CALENDAR_SHEET);

    pfisPreflightRunCase_(report, 'Auto Purpose T header/value is read independently from N:S', function () {
      PFIS_RUNTIME_RULE_CACHE = null;
      var before = pfisGetRuleRows()[0];
      pfisPreflightAssert_(before.autoPurpose === false, 'FALSE in Rules!T was not loaded as false.');
      try {
        rulesSheet.getRange(2, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(true);
        PFIS_RUNTIME_RULE_CACHE = null;
        var after = pfisGetRuleRows()[0];
        pfisPreflightAssert_(after.autoPurpose === true, 'TRUE in Rules!T was not loaded as true.');
        var exactParsed = {
          datetime: pfisCreateIndiaDate(2026, 10, 4, 13, 0, 0), datePrecision: 'DATETIME',
          amount: -125, bank: 'Axis Bank', accountType: 'Savings Account', instrument: 'UPI',
          type: 'expense', merchant: 'Test Merchant', counterparty: 'Test Merchant',
          refNo: 'UTRAUTOPURPOSE125', balanceAfter: ''
        };
        var exactRule = pfisEvaluateRules(exactParsed, 'Axis Bank paid INR 125 to Test Merchant.');
        pfisPreflightAssert_(exactRule.category === 'Food & Dining' && exactRule.autoPurpose === true,
          'Exact rule did not retain its explicit Auto Purpose permission.');
        pfisPreflightAssert_(pfisGetTrustedPurposeFromRule(exactRule, 'Test Merchant') === 'Test purchase',
          'Exact rule purpose was not trusted when Auto Purpose=TRUE.');
        var unmatchedAmount = Object.assign({}, exactParsed, { amount: -50, refNo: 'UTRAUTOPURPOSE050' });
        var fallbackRule = pfisEvaluateRules(unmatchedAmount, 'Axis Bank paid INR 50 to Test Merchant.');
        pfisPreflightAssert_(fallbackRule.category === 'Food & Dining' && fallbackRule.autoPurpose === false,
          'Unmatched amount incorrectly inherited Auto Purpose.');
        pfisPreflightAssert_(pfisGetTrustedPurposeFromRule(fallbackRule, 'Test Merchant') === '',
          'Unmatched amount inherited an amount-specific purpose.');
      } finally {
        rulesSheet.getRange(2, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(false);
        PFIS_RUNTIME_RULE_CACHE = null;
      }
      return 'Rules!T controls explicit purpose autofill; amount-mismatch fallback inherits category only';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Example Employer salary purpose is triggered by the transaction date last working day', function () {
      var before = rulesSheet.getRange(2, 7, 1, 17).getValues()[0];
      var transactionDate = pfisCreateIndiaDate(2026, 10, 30, 2, 34, 29);
      try {
        rulesSheet.getRange(2, 7).setValue('Salary from Example Employer for {{monthLabel}}');
        rulesSheet.getRange(2, 8).setValue(0);
        rulesSheet.getRange(2, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(false);
        rulesSheet.getRange(2, PFIS_RULE_PURPOSE_TRIGGER_COLUMN, 1, 3)
          .setValues([['LAST_WORKING_DAY_OF_MONTH', 'EMPLOYER_DEMO', 1]]);
        PFIS_RUNTIME_RULE_CACHE = null;
        var parsed = {
          datetime: transactionDate, datePrecision: 'DATETIME', amount: -125,
          bank: 'Axis Bank', accountType: 'Savings Account', instrument: 'UPI',
          type: 'expense', merchant: 'Test Merchant', counterparty: 'Test Merchant',
          refNo: 'UTRHCLSALARYTEST', balanceAfter: ''
        };
        var result = pfisEvaluateRules(parsed, 'Example Employer payroll notification at Test Merchant on 30/10/2026 02:34:29.');
        pfisPreflightAssert_(result.autoPurpose === false, 'The test must prove the working-day trigger works with Auto Purpose FALSE.');
        pfisPreflightAssert_(result.notes === 'Salary from Example Employer for Oct-26', 'Salary description used the wrong month: ' + result.notes);
        pfisPreflightAssert_(result.budgetMonthOffset === 1, 'Example Employer salary should allocate to next month.');
        pfisPreflightAssert_(pfisGetTrustedPurposeFromRule(result, 'Test Merchant', transactionDate) === 'Salary from Example Employer for Oct-26',
          'Last-working-day trigger did not authorize the salary purpose.');
        pfisPreflightAssert_(!pfisIsLastWorkingDayOfMonth(pfisCreateIndiaDate(2026, 10, 29, 12, 0, 0), 'EMPLOYER_DEMO'),
          '29 October should not be last working day while 30 October is a weekday.');
        holidaySheet.getRange(2, 1, 1, 4).setValues([[
          pfisCreateIndiaDate(2026, 10, 30, 12, 0, 0), 'EMPLOYER_DEMO', false, 'Synthetic Example Employer holiday override'
        ]]);
        PFIS_RUNTIME_HOLIDAY_CALENDAR_CACHE = null;
        pfisPreflightAssert_(!pfisIsLastWorkingDayOfMonth(transactionDate, 'EMPLOYER_DEMO'),
          'The employer-specific holiday override should make 30 October non-working.');
        pfisPreflightAssert_(pfisIsLastWorkingDayOfMonth(pfisCreateIndiaDate(2026, 10, 29, 12, 0, 0), 'EMPLOYER_DEMO'),
          '29 October should become the last working day after the holiday override.');
        holidaySheet.getRange(2, 1, 1, 4).clearContent();
        PFIS_RUNTIME_HOLIDAY_CALENDAR_CACHE = null;
      } finally {
        rulesSheet.getRange(2, 7, 1, 17).setValues([before]);
        rulesSheet.getRange(2, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(false);
        holidaySheet.getRange(2, 1, 1, 4).clearContent();
        PFIS_RUNTIME_RULE_CACHE = null;
        PFIS_RUNTIME_HOLIDAY_CALENDAR_CACHE = null;
      }
      return 'Transaction date controls earned-month purpose; Example Employer working-day calendar controls trigger; Budget Month +1 allocates to November';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Blank purpose and missing category are non-blocking', function () {
      var parsed = {
        datetime: pfisCreateIndiaDate(2026, 10, 5, 12, 0, 0), datePrecision: 'DATETIME',
        amount: -80, bank: 'Axis Bank', accountType: 'Savings Account', instrument: 'UPI',
        type: 'expense', merchant: 'Unknown Test Merchant', counterparty: 'Unknown Test Merchant',
        refNo: 'UTRMISCOPTIONAL80', balanceAfter: ''
      };
      var config = { account: 'AXIS_SAVINGS', cardName: '', instrument: 'UPI',
        isInternal: false, ambiguous: false, unresolved: false };
      var tx = pfisBuildTransaction(parsed, {}, 'SMS', '202610-999', 'SRC-PREFLIGHT', 'HASH-PREFLIGHT',
        pfisEmptyRuleResult(), config, '', null);
      pfisPreflightAssert_(tx.category === 'Miscellaneous', 'Missing category did not fall back to Miscellaneous.');
      pfisPreflightAssert_(tx.userNotes === '', 'A purpose was unexpectedly fabricated.');
      pfisPreflightAssert_(tx.needsReview === false && tx.validationFlag === 'VALID',
        'Blank purpose or Miscellaneous fallback incorrectly blocked transaction acceptance.');
      var state = pfisGetEnrichmentState(tx.category, tx.userNotes, ['Miscellaneous'], tx.merchant,
        tx.ruleApplied, tx.type);
      pfisPreflightAssert_(state.requiresCategoryClassification === true && state.requiresPurpose === true,
        'Unmatched expense should require category classification first and purpose next.');
      return 'Unmatched expense => Miscellaneous classification first, then a Purpose question; no integrity-review blocker';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Different amount reuses merchant category only', function () {
      PFIS_RUNTIME_RULE_CACHE = null;
      var parsed = {
        datetime: pfisCreateIndiaDate(2026, 10, 4, 12, 0, 0), datePrecision: 'DATETIME',
        amount: -50, bank: 'Axis Bank', accountType: 'Savings Account', instrument: 'UPI',
        type: 'expense', merchant: 'Test Merchant', counterparty: 'Test Merchant',
        refNo: 'UTRFALLBACKUNIT50', balanceAfter: ''
      };
      var result = pfisEvaluateRules(parsed, 'Axis Bank paid INR 50 to Test Merchant.');
      pfisPreflightAssert_(result.category === 'Food & Dining', 'Merchant category fallback failed: ' + JSON.stringify(result));
      pfisPreflightAssert_(result.ruleType === 'MERCHANT_CATEGORY_FALLBACK', 'Fallback source was not recorded.');
      pfisPreflightAssert_(result.notes === '' && result.autoPurpose === false, 'Amount-specific purpose leaked into fallback.');
      pfisPreflightAssert_(result.typeOverride === '' && result.accountOverride === '' && result.cardNameOverride === '',
        'Amount-specific type/account/card override leaked into fallback.');
      var state = pfisGetEnrichmentState(result.category, '', ['Food & Dining', 'Transport', 'Bills & subscription'],
        'Test Merchant', result.ruleApplied, 'expense');
      pfisPreflightAssert_(state.requiresCategoryClassification === false && state.requiresPurpose === true &&
        state.purposePromptReason === 'MERCHANT_RULE_VARIANCE',
        'A merchant-only fallback must request purpose when the transaction-specific rule did not match.');
      pfisPreflightAssert_(pfisRecommendNextAction('ACCEPTED', {
        category: result.category, userNotes: '', merchant: 'Test Merchant', type: 'expense',
        ruleApplied: result.ruleApplied, needsReview: false, reviewReason: ''
      }, state) === 'ASK_PURPOSE', 'A broad merchant fallback must ask what this different transaction was for.');
      var exactRuleState = pfisGetEnrichmentState('Food & Dining', '', ['Food & Dining'], 'Test Merchant',
        'PR-TEST-001', 'expense');
      pfisPreflightAssert_(exactRuleState.requiresPurpose === true &&
        exactRuleState.purposePromptReason === 'KNOWN_MERCHANT_TRANSACTION_CONTEXT',
        'A known merchant with no trusted Purpose must ask whether this is a usual or different transaction.');
      var unmatchedExpenseState = pfisGetEnrichmentState('Shopping', '', ['Shopping'], 'New Merchant',
        '', 'expense');
      pfisPreflightAssert_(unmatchedExpenseState.requiresPurpose === true,
        'An unmatched expense must ask for Purpose regardless of amount.');
      var nonExpenseState = pfisGetEnrichmentState('Investment & savings', '', ['Investment & savings'],
        'New Investment Counterparty', '', 'investment');
      pfisPreflightAssert_(nonExpenseState.requiresPurpose === false,
        'Purpose collection policy must not prompt for non-expense transactions.');
      var mappingReviewState = pfisGetEnrichmentState('Shopping', '', ['Shopping'],
        'Known Merchant', 'PR-TEST-001', 'expense');
      pfisPreflightAssert_(pfisRecommendNextAction('ACCEPTED', {
        category: 'Shopping', userNotes: '', merchant: 'Known Merchant', type: 'expense',
        ruleApplied: 'PR-TEST-001', needsReview: true, reviewReason: 'config_mapping_unresolved'
      }, mappingReviewState) === 'ASK_PURPOSE',
        'A non-hard account-mapping review must not suppress the independent Purpose question.');
      pfisPreflightAssert_(pfisRecommendNextAction('CONFLICT', {
        category: 'Shopping', userNotes: '', merchant: 'Known Merchant', type: 'expense',
        ruleApplied: 'PR-TEST-001', needsReview: true, reviewReason: 'source_conflict'
      }, mappingReviewState) === 'REVIEW',
        'A serious source conflict must retain review priority over Purpose.');
      return 'All blank-purpose expenses ask; known merchant context is distinguished; only hard integrity conflicts block the Purpose question';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Conflicting merchant category evidence fails closed', function () {
      var rules = [
        { enabled: true, matchType: 'AMOUNT+MERCHANT', amount: 150, merchantContains: 'Known Merchant',
          category: 'Housing & utilities', merchantOverride: 'Known Utility', ruleId: 'R1', rowNumber: 2 },
        { enabled: true, matchType: 'MERCHANT', merchantContains: 'Known Merchant',
          category: 'Healthcare', merchantOverride: 'Known Clinic', ruleId: 'R2', rowNumber: 3 }
      ];
      var result = pfisBuildMerchantCategoryFallback_(rules, 'Known Merchant', ['Housing & utilities', 'Healthcare']);
      pfisPreflightAssert_(result.category === '', 'Conflicting categories should not be guessed.');
      pfisPreflightAssert_(result.ruleType === '', 'Ambiguous fallback should not claim a matched rule.');
      return 'Conflicting category mappings leave category unresolved for fallback classification';
    }, startedAt);

    // M/N/O and AJ/AK are literal FALSE defaults; no transaction data exists in the row.
    [13, 14, 15, 36, 37].forEach(function (col) { txSheet.getRange(2, col).setValue(false); });
    pfisPreflightRunCase_(report, 'Checkbox-only transaction row can be reused', function () {
      var row = pfisGetNextAvailableRow(txSheet, 1);
      pfisPreflightAssert_(row === 2, 'Expected safe row reuse at row 2, got ' + row + '.');
      return 'FALSE-only checkbox row safely resolves to row 2';
    }, startedAt);

    // A blank key with non-key content must never be overwritten.
    sourceSheet.getRange(2, 2).setValue('PRESERVE_THIS_PARTIAL_ROW');
    pfisPreflightRunCase_(report, 'Partially populated source row is not reused', function () {
      var row = pfisGetNextAvailableRow(sourceSheet, 1);
      pfisPreflightAssert_(row === 3, 'Expected append below preserved row 2; got ' + row + '.');
      pfisPreflightAssert_(sourceSheet.getRange(2, 2).getValue() === 'PRESERVE_THIS_PARTIAL_ROW', 'Sentinel was changed.');
      return 'Partial row preserved; new source row should be row 3 or later';
    }, startedAt);

    var testToken = pfisString(PropertiesService.getScriptProperties().getProperty('WEB_APP_SECRET'));

    pfisPreflightRunCase_(report, 'Merchant rules and Config match distinctive phrases in linked source evidence', function () {
      var configSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.config);
      var categoriesSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.categories);
      var oldCategory = categoriesSheet.getRange(6, 1, 1, 2).getValues()[0];
      var newRuleRows = [];
      var newConfigRows = [];
      var patterns = ['CreditCard Payment', 'SBI Cards and Payme'];
      try {
        categoriesSheet.getRange(6, 1, 1, 2).setValues([['Credit card payments', true]]);
        patterns.forEach(function (pattern, index) {
          var ruleRow = new Array(23).fill('');
          ruleRow[0] = true; ruleRow[1] = 'MERCHANT'; ruleRow[3] = pattern;
          ruleRow[4] = 'Credit card payments'; ruleRow[6] = '';
          ruleRow[7] = 0; ruleRow[8] = false; ruleRow[9] = 'card_payment';
          ruleRow[12] = 50 + index; ruleRow[13] = 'PFIS-TEST-CC-' + (index + 1);
          ruleRow[14] = 'Merchant Rule'; ruleRow[15] = 'UPI'; ruleRow[16] = false;
          ruleRow[17] = ''; ruleRow[18] = 'Test-only credit card settlement rule';
          ruleRow[19] = false; ruleRow[20] = ''; ruleRow[21] = ''; ruleRow[22] = 0;
          newRuleRows.push(ruleRow);
          var cfgRow = new Array(10).fill('');
          cfgRow[0] = 'Axis Bank'; cfgRow[1] = 'Savings Account'; cfgRow[3] = pattern;
          cfgRow[4] = 'AXIS_SAVINGS'; cfgRow[5] = 'Axis Savings Account';
          cfgRow[6] = 'UPI'; cfgRow[7] = true; cfgRow[8] = 50 + index;
          newConfigRows.push(cfgRow);
        });
        rulesSheet.getRange(rulesSheet.getLastRow() + 1, 1, 2, 23).setValues(newRuleRows);
        configSheet.getRange(configSheet.getLastRow() + 1, 1, 2, 10).setValues(newConfigRows);
        PFIS_RUNTIME_RULE_CACHE = null; PFIS_RUNTIME_CONFIG_CACHE = null; PFIS_RUNTIME_CATEGORY_CACHE = null;

        patterns.forEach(function (pattern, index) {
          var evidence = index === 0
            ? 'Axis Bank A/c AXIS_SAVINGS debited INR 2,397.46 by CreditCard Payment XX.'
            : 'Axis Bank A/c AXIS_SAVINGS debited INR 41,091.74 UPI SBI Cards and Payme.';
          var parsed = {
            datetime: pfisCreateIndiaDate(2026, 10, 30, 6, 45, 0), datePrecision: 'DATETIME',
            amount: index === 0 ? -2397.46 : -41091.74, bank: 'Axis Bank',
            accountType: 'Savings Account', instrument: 'UPI', type: 'expense',
            merchant: index === 0 ? 'Axis Credit Card Bill' : 'SBI Cards and Payme',
            counterparty: index === 0 ? 'XX' : 'SBI Cards and Payme',
            refNo: index === 0 ? '' : '132062254019', balanceAfter: ''
          };
          pfisPreflightAssert_(pfisMerchantPatternMatches_(pattern, parsed, evidence),
            'Configured phrase did not match original source evidence: ' + pattern);
          var matchedRule = pfisEvaluateRules(parsed, evidence);
          pfisPreflightAssert_(matchedRule.category === 'Credit card payments' &&
            matchedRule.typeOverride === 'card_payment',
            'Rule did not assign card payment category/type for ' + pattern + ': ' + JSON.stringify(matchedRule));
          var config = pfisResolveConfig(parsed, evidence);
          pfisPreflightAssert_(config.account === 'AXIS_SAVINGS' && config.isInternal === true,
            'Config did not mark the verified own savings account as internal for ' + pattern + ': ' + JSON.stringify(config));
        });
      } finally {
        if (oldCategory[0] !== null || oldCategory[1] !== null) {
          categoriesSheet.getRange(6, 1, 1, 2).setValues([oldCategory]);
        } else {
          categoriesSheet.getRange(6, 1, 1, 2).clearContent();
        }
        PFIS_RUNTIME_RULE_CACHE = null; PFIS_RUNTIME_CONFIG_CACHE = null; PFIS_RUNTIME_CATEGORY_CACHE = null;
      }
      return 'Both original-source merchant phrases correctly drive card_payment Rules and own-account internal Config mappings';
    }, startedAt);

    pfisPreflightRunCase_(report, 'Historical card-payment reclassification uses linked source evidence and audits changes', function () {
      var configSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.config);
      var categoriesSheet = testSpreadsheet.getSheetByName(PFIS_SHEETS.categories);
      var oldCategory = categoriesSheet.getRange(6, 1, 1, 2).getValues()[0];
      var baseRuleRow = rulesSheet.getLastRow() + 1;
      var baseConfigRow = configSheet.getLastRow() + 1;
      var rule = new Array(23).fill('');
      rule[0] = true; rule[1] = 'MERCHANT'; rule[3] = 'CreditCard Payment';
      rule[4] = 'Credit card payments'; rule[9] = 'card_payment';
      rule[12] = 60; rule[13] = 'PFIS-TEST-RECLASS-CC';
      rule[14] = 'Merchant Rule'; rule[18] = 'Test historical card settlement';
      var config = new Array(10).fill('');
      config[0] = 'Axis Bank'; config[1] = 'Savings Account'; config[3] = 'CreditCard Payment';
      config[4] = 'AXIS_SAVINGS'; config[5] = 'Axis Savings Account'; config[6] = 'UPI';
      config[7] = true; config[8] = 60;
      try {
        categoriesSheet.getRange(6, 1, 1, 2).setValues([['Credit card payments', true]]);
        rulesSheet.getRange(baseRuleRow, 1, 1, 23).setValues([rule]);
        configSheet.getRange(baseConfigRow, 1, 1, 10).setValues([config]);
        PFIS_RUNTIME_RULE_CACHE = null; PFIS_RUNTIME_CONFIG_CACHE = null; PFIS_RUNTIME_CATEGORY_CACHE = null;

        var transactionId = 'PFIS-TEST-RECLASS-CC-001';
        var sourceId = 'SRC-PFIS-TEST-RECLASS-CC-001';
        var raw = 'Axis Bank A/c AXIS_SAVINGS debited INR 2,397.46 on 30/10/2026 by CreditCard Payment XX.';
        var parsed = {
          datetime: pfisCreateIndiaDate(2026, 10, 30, 6, 42, 35), datePrecision: 'DATETIME',
          amount: -2397.46, bank: 'Axis Bank', accountType: 'Savings Account',
          instrument: 'UPI', type: 'expense', merchant: 'Axis Credit Card Bill',
          counterparty: 'XX', refNo: '', balanceAfter: ''
        };
        var initialConfig = {
          account: 'AXIS_SAVINGS', cardName: 'Axis Savings Account', instrument: 'UPI',
          isInternal: false, ambiguous: false, unresolved: false
        };
        var initial = pfisBuildTransaction(parsed, { originalText: raw }, 'SMS', transactionId,
          sourceId, pfisComputeSourceHash('SMS', raw), pfisEmptyRuleResult(), initialConfig,
          'enrichment_required', false);
        // Mirror the current workbook's legacy state: approved flags but stale
        // enrichment_required text left in Review Reason.
        initial.needsReview = false;
        initial.reviewStatus = 'Approved';
        initial.validationFlag = 'VALID';
        pfisAppendTransaction(initial, 'Synthetic historical classification test');
        pfisAppendSourceRow({
          sourceId: sourceId, receivedAt: new Date(), sourceType: 'SMS', sender: 'PFIS TEST',
          subject: '', rawBody: raw, sourceHash: pfisComputeSourceHash('SMS', raw),
          parserVersion: PARSER_VERSION, parseStatus: 'ACCEPTED', extractedAmount: parsed.amount,
          extractedDate: parsed.datetime, datePrecision: 'DATETIME', accountIdentifier: 'AXIS_SAVINGS',
          extractedMerchant: parsed.merchant, extractedReferenceNo: '', linkedTxnId: transactionId,
          ingestedAt: new Date(), processingError: '', archivedFlag: false, notes: 'Synthetic test evidence',
          requestId: 'PFIS-TEST-RECLASS-SOURCE', batchId: ''
        });
        PFIS_RUNTIME_SOURCE_CACHE = null; PFIS_RUNTIME_TRANSACTION_CACHE = null;
        var before = pfisGetTransaction(transactionId, false);
        var result = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'reclassifyfromevidence', transactionId: transactionId,
          reason: 'Apply verified card payment Rules and Config',
          actor: 'PFIS_PREFLIGHT_TEST', requestId: 'PFIS-TEST-RECLASS-CC-APPLY'
        }), 'POST');
        pfisPreflightAssert_(result && result.success === true &&
          ['RECLASSIFIED', 'RECLASSIFIED_REVIEW_CLEARED'].indexOf(result.status) >= 0,
          'Evidence reclassification did not succeed: ' + JSON.stringify(result));
        var after = pfisGetTransaction(transactionId, false);
        pfisPreflightAssert_(after.category === 'Credit card payments' &&
          after.type === 'card_payment' && after.isInternalTransfer === true,
          'Reclassification did not apply category/type/internal classification: ' + JSON.stringify(after));
        pfisPreflightAssert_(after.needsReview === false && after.reviewStatus === 'Approved' &&
          after.reviewReason === '',
          'Stale enrichment review reason was not cleared while preserving the already-approved state.');
        pfisPreflightAssert_(after.amount === before.amount && after.dateTime.getTime() === before.dateTime.getTime() &&
          after.bank === before.bank && after.merchant === before.merchant && after.refNo === before.refNo,
          'Reclassification modified immutable financial facts.');
        var changes = pfisReadFixedRows(testSpreadsheet.getSheetByName(PFIS_SHEETS.changes), PFIS_CHANGE_FIELDS.length)
          .map(function (row) { return pfisObjectFromRow(row, PFIS_CHANGE_FIELDS); });
        pfisPreflightAssert_(changes.some(function (change) {
          return change.transactionId === transactionId && change.field === 'isInternalTransfer' &&
            change.newValue === 'true';
        }), 'Reclassification did not write Change Log audit for internal transfer flag.');
        pfisPreflightAssert_(changes.some(function (change) {
          return change.transactionId === transactionId && change.field === 'reviewReason' &&
            change.oldValue === 'enrichment_required' && change.newValue === '';
        }), 'Reclassification did not audit the stale enrichment review-reason cleanup.');
        return 'Category/type/internal status updated from linked evidence; financial facts preserved; review cleared and audited';
      } finally {
        categoriesSheet.getRange(6, 1, 1, 2).setValues([oldCategory]);
        PFIS_RUNTIME_RULE_CACHE = null; PFIS_RUNTIME_CONFIG_CACHE = null; PFIS_RUNTIME_CATEGORY_CACHE = null;
      }
    }, startedAt);

    var txnStringSms = '01/10/2026 10:00:00|-125.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRTEST123456|';
    var originalSms = 'Axis Bank alert: INR 125.00 debited at Test Merchant on 01/10/2026 10:00:00. Description: household groceries. Account 1234. UTR UTRTEST123456.';
    var originalEmail = 'Axis Bank email alert: INR 125.00 debited at Test Merchant on 01/10/2026 10:10:00. Account 1234. UTR UTRTEST123456.';

    var smsResponse = pfisPreflightRunCase_(report, 'End-to-end SMS insertion', function () {
      var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
        action: 'ingest', sourceType: 'SMS', txnString: txnStringSms,
        originalText: originalSms, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-SMS-001'
      }), 'POST');
      pfisPreflightAssert_(response && response.success === true, 'SMS ingestion failed: ' + JSON.stringify(response));
      pfisPreflightAssert_(response.status === 'ACCEPTED', 'Unexpected SMS status: ' + response.status);
      pfisPreflightAssert_(!!response.transactionId, 'SMS response has no transactionId.');
      pfisPreflightAssert_(response.transaction && response.transaction.category === 'Food & Dining', 'Configured rule did not apply category.');
      pfisPreflightAssert_(response.transaction.account === 'AXIS_SAVINGS', 'Config Text Pattern did not map AXIS_SAVINGS.');
      pfisPreflightAssert_(response.transaction.ruleApplied === 'TEST-RULE', 'Configured rule ID was not applied.');
      var rowNumber = pfisFindTransactionRow(response.transactionId);
      pfisPreflightAssert_(rowNumber === 2, 'The new transaction did not reuse the checkbox-only row 2; actual row ' + rowNumber + '.');
      pfisWriteOptionalBudgetPeriods(rowNumber, {
        dateTime: pfisCreateIndiaDate(2026, 10, 30, 2, 34, 29),
        type: 'income', category: 'Income', budgetMonthOffset: 1
      }, txSheet);
      var incomeMonth = txSheet.getRange(rowNumber, 41).getValue();
      var budgetMonth = txSheet.getRange(rowNumber, 40).getValue();
      pfisPreflightAssert_(Utilities.formatDate(incomeMonth, PFIS_TIME_ZONE, 'yyyy-MM-dd') === '2026-10-01',
        'Income Month must be October.');
      pfisPreflightAssert_(Utilities.formatDate(budgetMonth, PFIS_TIME_ZONE, 'yyyy-MM-dd') === '2026-11-01',
        'Budget Month must be November for October income.');
      return response;
    }, startedAt);

    if (smsResponse && smsResponse.transactionId) {
      pfisPreflightRunCase_(report, 'Gemini Purpose suggestions require explicit approval and are applied through Change Log', function () {
        var queue = testSpreadsheet.getSheetByName(PFIS_PURPOSE_REVIEW_SHEET);
        var purpose = 'Household grocery purchase';
        var sourceId = pfisString(smsResponse.sourceId);
        pfisPreflightAssert_(!!sourceId, 'SMS sourceId is required for evidence-linked Purpose approval.');
        var proposedAt = new Date();
        queue.appendRow([
          'PFIS-TEST-PURPOSE-001', smsResponse.transactionId,
          pfisCreateIndiaDate(2026, 10, 1, 10, 0, 0), 'Test Merchant', -125,
          'Food & Dining', 'expense', purpose,
          'Synthetic source alert explicitly describes a grocery purchase.',
          sourceId, 0.92, 'SUGGESTED', proposedAt, '', '', '', ''
        ]);
        var suggestionRow = queue.getLastRow();
        var before = pfisGetTransaction(smsResponse.transactionId, false);
        pfisPreflightAssert_(before.userNotes === '', 'Test transaction should begin with blank Purpose.');
        var notApproved = PFIS_APPLY_APPROVED_PURPOSE_SUGGESTIONS();
        pfisPreflightAssert_(notApproved.applied === 0, 'Gemini suggestion was applied without human approval.');
        pfisPreflightAssert_(pfisGetTransaction(smsResponse.transactionId, false).userNotes === '',
          'Purpose changed while suggestion status was SUGGESTED.');
        queue.getRange(suggestionRow, 12).setValue('APPROVED');
        queue.getRange(suggestionRow, 14).setValue('PFIS TEST REVIEWER');
        queue.getRange(suggestionRow, 15).setValue(new Date());
        var applied = PFIS_APPLY_APPROVED_PURPOSE_SUGGESTIONS();
        pfisPreflightAssert_(applied.applied === 1 && applied.failed === 0,
          'Approved purpose suggestion was not applied: ' + JSON.stringify(applied));
        var stored = pfisGetTransaction(smsResponse.transactionId, false);
        pfisPreflightAssert_(stored.userNotes === purpose, 'Approved Purpose was not written to the canonical ledger.');
        pfisPreflightAssert_(stored.needsReview === false, 'Purpose enrichment created a review blocker.');
        var changeRows = pfisReadFixedRows(testSpreadsheet.getSheetByName(PFIS_SHEETS.changes), PFIS_CHANGE_FIELDS.length)
          .map(function (row) { return pfisObjectFromRow(row, PFIS_CHANGE_FIELDS); });
        pfisPreflightAssert_(changeRows.some(function (change) {
          return change.transactionId === smsResponse.transactionId &&
            change.field === 'userNotes' && change.newValue === purpose &&
            change.actor === 'PFIS TEST REVIEWER';
        }), 'Purpose update did not create the expected Change Log audit row.');
        var secondRun = PFIS_APPLY_APPROVED_PURPOSE_SUGGESTIONS();
        pfisPreflightAssert_(secondRun.applied === 0, 'Already applied Purpose suggestion was processed again.');
        pfisPreflightAssert_(pfisString(queue.getRange(suggestionRow, 12).getValue()) === 'APPLIED',
          'Purpose Review Queue row was not marked APPLIED.');
        return 'SUGGESTED did not write; human APPROVED applied Purpose via normal update/audit path; repeat run did not overwrite';
      }, startedAt);
      // Simulate a legacy source row whose extracted date is stored as a DD/MM/YYYY text value.
      pfisPreflightRunCase_(report, 'Legacy non-ISO source date is preserved for reconciliation', function () {
        var sourceIdCell = sourceSheet.getRange(3, 1).getValue();
        pfisPreflightAssert_(!!sourceIdCell, 'Expected first SMS source at row 3 after the preserved partial row.');
        sourceSheet.getRange(3, 11).setNumberFormat('@').setValue('01/10/2026 10:00:00');
        return 'Existing source extractedDate changed to an explicit legacy DD/MM/YYYY text value in test workbook';
      }, startedAt);

      var emailResponse = pfisPreflightRunCase_(report, 'Delayed email reconciles by same bank/reference/amount/day', function () {
        var emailTxnString = '01/10/2026 10:10:00|-125.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRTEST123456|';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'EMAIL', txnString: emailTxnString,
          originalText: originalEmail, sender: 'PFIS TEST EMAIL', subject: 'Payment alert', requestId: 'PFIS-TEST-EMAIL-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'Email ingestion failed: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.status === 'RECONCILED', 'Delayed email did not reconcile: ' + response.status);
        pfisPreflightAssert_(response.transactionId === smsResponse.transactionId, 'Email created/linked the wrong transaction.');
        return response;
      }, startedAt);

      pfisPreflightRunCase_(report, 'Generic Unspecified bank email links to exact-time account debit', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var debitTxn = '02/10/2026 12:30:00|-128.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRGENERIC123456|NA';
        var debitText = 'Axis Bank SMS: INR 128.00 debited at Test Merchant on 02/10/2026 12:30:00. Account 1234. UTR UTRGENERIC123456.';
        var seed = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: debitTxn, originalText: debitText,
          sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-GENERIC-SEED'
        }), 'POST');
        pfisPreflightAssert_(seed && seed.success === true && seed.status === 'ACCEPTED', 'Generic match seed failed: ' + JSON.stringify(seed));
        var genericTxn = '02/10/2026 12:30:00|-128.00|Axis Bank|Savings Account|UPI|expense|Unspecified|Unspecified|UTRGENERIC123456|NA';
        var genericEmail = 'Axis Bank email: Amount Debited INR 128.00. Merchant: Unspecified. Original transaction merchant detail: Test Merchant. Account 1234. Date & Time: 02/10/2026 12:30:00 IST. UTR UTRGENERIC123456.';
        var linked = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'EMAIL', txnString: genericTxn, originalText: genericEmail,
          sender: 'PFIS TEST EMAIL', subject: 'Generic merchant notification', requestId: 'PFIS-TEST-GENERIC-EMAIL'
        }), 'POST');
        pfisPreflightAssert_(linked && linked.success === true && linked.status === 'RECONCILED',
          'Generic merchant cross-channel match failed: ' + JSON.stringify(linked));
        pfisPreflightAssert_(linked.transactionId === seed.transactionId, 'Generic alert linked to the wrong canonical row.');
        pfisPreflightAssert_(linked.transactionInserted === false, 'Generic email inserted a second ledger row.');
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === before + 1,
          'Expected exactly one new canonical transaction for the two generic-alert sources.');
        return 'Unspecified email linked by exact bank + amount + transaction time + resolved account; no second transaction';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Wallet payment confirmation links to card-issuer acknowledgement', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var walletTxn = '02/10/2026 15:00:00|-4537.00|Amazon Pay|Wallet|UPI|card_payment|ICICI Credit Card Bill|ICICI Bank|ORDERICICI4537|NA';
        var walletText = 'Amazon Pay: Your Credit Card Bill Payment is successful. Paid to ICICI Bank. Amount INR 4537.00. Order Id ORDERICICI4537.';
        var wallet = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'EMAIL', txnString: walletTxn, originalText: walletText,
          sender: 'PFIS TEST AMAZON PAY', subject: 'Payment successful', requestId: 'PFIS-TEST-CARD-WALLET'
        }), 'POST');
        pfisPreflightAssert_(wallet && wallet.success === true && wallet.status === 'ACCEPTED',
          'Wallet/card payment seed failed: ' + JSON.stringify(wallet));
        var issuerTxn = '02/10/2026 15:05:00|-4537.00|ICICI Bank|Credit Card|Credit Card|card_payment|ICICI Credit Card Bill|ICICI Bank|ICICIREF4537|NA';
        var issuerText = 'ICICI Bank: Payment of INR 4537.00 received towards your ICICI Credit Card on 02/10/2026 15:05:00. Reference ICICIREF4537.';
        var issuer = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: issuerTxn, originalText: issuerText,
          sender: 'ICICI TEST SMS', requestId: 'PFIS-TEST-CARD-ISSUER'
        }), 'POST');
        pfisPreflightAssert_(issuer && issuer.success === true && issuer.status === 'RECONCILED',
          'Card issuer event did not link to the wallet/payment event: ' + JSON.stringify(issuer));
        pfisPreflightAssert_(issuer.transactionId === wallet.transactionId, 'Card issuer alert linked to the wrong settlement.');
        pfisPreflightAssert_(issuer.paymentEventLinked === true, 'Response did not identify payment-event linkage.');
        pfisPreflightAssert_(issuer.transactionInserted === false, 'Issuer acknowledgement created a second canonical transaction.');
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === before + 1,
          'Wallet and issuer notifications should produce exactly one canonical payment event.');
        return 'Wallet and ICICI issuer confirmations retained as source evidence linked to one card-payment ledger event';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Cross-channel opposite-flow card payment (-9780.26 OUTFLOW vs +9780.26 INFLOW within 48h) reconciles for ICICI', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var outflowTxn = '04/10/2026 10:00:00|-9780.26|Amazon Pay|Wallet|UPI|card_payment|ICICI Bank Credit Card Bill|ICICI Bank|ORDERICICI9780|NA';
        var outflowText = 'Amazon Pay: Your ICICI Bank Credit Card Bill payment of INR 9780.26 is successful on 04/10/2026 10:00:00. Order Id ORDERICICI9780.';
        var outflow = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'EMAIL', txnString: outflowTxn, originalText: outflowText,
          sender: 'PFIS TEST AMAZON PAY', subject: 'Payment successful', requestId: 'PFIS-TEST-ICICI-OUTFLOW-9780'
        }), 'POST');
        pfisPreflightAssert_(outflow && outflow.success === true && outflow.status === 'ACCEPTED',
          'Outflow card-payment seed failed: ' + JSON.stringify(outflow));

        var inflowTxn = '05/10/2026 09:30:00|+9780.26|ICICI Bank|Credit Card|Credit Card|card_payment|ICICI Credit Card Bill|ICICI Bank|ICICIREF9780|NA';
        var inflowText = 'ICICI Bank: Payment of INR 9,780.26 received towards your ICICI Credit Card on 05/10/2026 09:30:00. Reference ICICIREF9780.';
        var inflow = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: inflowTxn, originalText: inflowText,
          sender: 'ICICI TEST SMS', requestId: 'PFIS-TEST-ICICI-INFLOW-9780'
        }), 'POST');
        pfisPreflightAssert_(inflow && inflow.success === true && inflow.status === 'RECONCILED',
          'Opposite-flow card issuer inflow did not reconcile: ' + JSON.stringify(inflow));
        pfisPreflightAssert_(inflow.transactionId === outflow.transactionId,
          'Opposite-flow inflow linked to the wrong transaction.');
        pfisPreflightAssert_(inflow.paymentEventLinked === true,
          'Response did not identify payment-event linkage.');
        pfisPreflightAssert_(inflow.transactionInserted === false,
          'Opposite-flow inflow inserted a second canonical transaction.');
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === before + 1,
          'Opposite-flow card payment should produce only one Transaction Log row.');

        var reconciledSource = pfisFindSourceById(inflow.sourceId);
        pfisPreflightAssert_(!!reconciledSource && reconciledSource.parseStatus === 'RECONCILED' &&
          reconciledSource.linkedTxnId === outflow.transactionId,
          'Source Log did not record RECONCILED with Linked Txn ID.');
        return 'Opposite-flow -9780.26 OUTFLOW and +9780.26 INFLOW within 48h reconciled to one ICICI card_payment event';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Same-channel issuer receipt links when one reference is absent', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var firstTxn = '03/10/2026|-1500.00|SBI Card|Credit Card|Credit Card|card_payment|SBI Credit Card Payment|SBI Card|NA|NA';
        var firstText = 'SBI Card SMS: We have received your payment of INR 1500.00 via UPI towards your credit card on 03/10/2026.';
        var first = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: firstTxn, originalText: firstText,
          sender: 'PFIS TEST SBI SMS', requestId: 'PFIS-TEST-SBI-CARD-FIRST'
        }), 'POST');
        pfisPreflightAssert_(first && first.success && first.status === 'ACCEPTED',
          'First SBI card payment notification failed: ' + JSON.stringify(first));
        var secondTxn = '03/10/2026|-1500.00|SBI Card|Credit Card|Credit Card|card_payment|SBI Credit Card Payment|SBI Card|SBIRECEIPT1500|NA';
        var secondText = 'SBI Card SMS: Payment of INR 1500.00 has been credited to your SBI Card account on 03/10/2026. Reference SBIRECEIPT1500.';
        var second = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: secondTxn, originalText: secondText,
          sender: 'PFIS TEST SBI SMS', requestId: 'PFIS-TEST-SBI-CARD-SECOND'
        }), 'POST');
        pfisPreflightAssert_(second && second.success && second.status === 'RECONCILED',
          'Same-channel card issuer messages did not reconcile: ' + JSON.stringify(second));
        pfisPreflightAssert_(second.transactionId === first.transactionId,
          'Same-channel issuer receipt did not link to the first payment event.');
        pfisPreflightAssert_(second.transactionInserted === false,
          'Same-channel issuer acknowledgement created another canonical row.');
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === before + 1,
          'Expected one canonical row for two same-channel issuer notifications.');
        return 'Same issuer + card account + amount + date + unique candidate linked when only one reference was provided';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Exact SMS replay is idempotent', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var sourcesBefore = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: txnStringSms,
          originalText: originalSms, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-SMS-REPLAY'
        }), 'POST');
        var after = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var sourcesAfter = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        pfisPreflightAssert_(response && response.success === true && response.status === 'IDEMPOTENT_REPLAY', 'Replay was not idempotent: ' + JSON.stringify(response));
        pfisPreflightAssert_(before === after, 'Replay inserted a new transaction.');
        pfisPreflightAssert_(sourcesBefore === sourcesAfter, 'Replay inserted a new source row.');
        return 'Replay returned existing transaction without increasing transaction/source counts';
      }, startedAt);

      var exactDuplicateResponse = pfisPreflightRunCase_(report, 'Same-channel exact transaction duplicate is suppressed', function () {
        var beforeTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var beforeSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var variantBody = originalSms + ' Extra footer included in this delivery.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: txnStringSms,
          originalText: variantBody, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-SMS-SAME-TIME-DUP'
        }), 'POST');
        var afterTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var afterSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        pfisPreflightAssert_(response && response.success === true, 'Exact duplicate suppression failed: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.status === 'DUPLICATE_SUPPRESSED', 'Expected DUPLICATE_SUPPRESSED, got ' + response.status + '.');
        pfisPreflightAssert_(response.transactionId === smsResponse.transactionId, 'Suppressed duplicate did not link to the original transaction.');
        pfisPreflightAssert_(response.transactionInserted === false, 'Response did not confirm that no transaction was inserted.');
        pfisPreflightAssert_(afterTransactions === beforeTransactions, 'Exact duplicate created a new Transaction Log row.');
        pfisPreflightAssert_(afterSources === beforeSources + 1, 'Duplicate evidence was not retained in Source Log.');
        var sourceRow = pfisFindSourceById(response.sourceId);
        pfisPreflightAssert_(sourceRow && sourceRow.linkedTxnId === smsResponse.transactionId, 'Duplicate source was not linked to the original transaction.');
        pfisPreflightAssert_(sourceRow.parseStatus === 'DUPLICATE_SUPPRESSED', 'Source row status did not record suppression.');
        return 'No Transaction Log insert; one Source Log evidence row linked to ' + smsResponse.transactionId;
      }, startedAt);

      pfisPreflightRunCase_(report, 'Replay of a suppressed duplicate source is idempotent', function () {
        var variantBody = originalSms + ' Extra footer included in this delivery.';
        var beforeTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var beforeSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: txnStringSms,
          originalText: variantBody, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-SMS-SUPPRESSED-REPLAY'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true && response.status === 'IDEMPOTENT_REPLAY', 'Suppressed-source replay was not idempotent: ' + JSON.stringify(response));
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === beforeTransactions, 'Suppressed-source replay inserted a transaction.');
        pfisPreflightAssert_(pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-') === beforeSources, 'Suppressed-source replay inserted a source.');
        return 'Replaying the suppressed source inserted neither transaction nor source rows';
      }, startedAt);

      var duplicateResponse = pfisPreflightRunCase_(report, 'Similar same-channel alert becomes review candidate', function () {
        var duplicateTxnString = '01/10/2026 10:02:00|-125.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRDIFFERENT98765|';
        var duplicateText = 'Axis Bank alert reference UTRDIFFERENT98765: INR 125.00 debited at Test Merchant on 01/10/2026 10:02:00. Account 1234. Test event B.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: duplicateTxnString,
          originalText: duplicateText, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-SMS-DUP-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'Duplicate candidate ingestion failed: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.status === 'DUPLICATE_CANDIDATE', 'Similar same-channel alert was not flagged: ' + response.status);
        pfisPreflightAssert_(response.transaction && response.transaction.validationFlag === 'DUPLICATE_CANDIDATE', 'Duplicate validation flag missing.');
        pfisPreflightAssert_(pfisFindTransactionRow(response.transactionId) >= 2,
          'A potential duplicate candidate must remain in the active Transaction Log.');
        pfisPreflightAssert_(pfisFindRowByValue(archiveSheet, 1, response.transactionId) < 2,
          'A potential duplicate must not be auto-archived.');
        pfisPreflightAssert_(response.transaction.needsReview === true,
          'A potential duplicate must remain in the review queue.');
        var pending = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'getpendingreview', limit: 100, requestId: 'PFIS-TEST-DUPLICATE-PENDING-QUEUE'
        }), 'POST');
        pfisPreflightAssert_((pending.data || []).some(function (item) { return item.transactionId === response.transactionId; }),
          'Potential duplicate is missing from getpendingreview.');
        var quality = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'getdataquality', requestId: 'PFIS-TEST-DUPLICATE-DATA-QUALITY'
        }), 'POST');
        pfisPreflightAssert_(quality.data && quality.data.needsReview >= 1,
          'Data quality Needs Review count did not include the duplicate candidate.');
        return response;
      }, startedAt);

      var conflictSeedResponse = pfisPreflightRunCase_(report, 'Cross-channel conflict seed SMS is inserted', function () {
        var seedTxnString = '01/10/2026 11:00:00|-90.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRCONFLICT123456|';
        var seedText = 'Axis Bank alert: INR 90.00 debited at Test Merchant on 01/10/2026 11:00:00. Account 1234. UTR UTRCONFLICT123456.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: seedTxnString,
          originalText: seedText, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-CONFLICT-SEED'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true && response.status === 'ACCEPTED', 'Conflict seed did not insert: ' + JSON.stringify(response));
        pfisPreflightAssert_(!!response.transactionId, 'Conflict seed has no transaction ID.');
        return response;
      }, startedAt);

      if (conflictSeedResponse && conflictSeedResponse.transactionId) {
        pfisPreflightRunCase_(report, 'Same reference with a conflicting amount is preserved and flagged', function () {
          var conflictTxnString = '01/10/2026 11:10:00|-95.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRCONFLICT123456|';
          var conflictText = 'Axis Bank email alert: INR 95.00 debited at Test Merchant on 01/10/2026 11:10:00. Account 1234. UTR UTRCONFLICT123456.';
          var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
            action: 'ingest', sourceType: 'EMAIL', txnString: conflictTxnString,
            originalText: conflictText, sender: 'PFIS TEST EMAIL', subject: 'Conflicting amount test', requestId: 'PFIS-TEST-CONFLICT-EMAIL'
          }), 'POST');
          pfisPreflightAssert_(response && response.success === true && response.status === 'CONFLICT', 'Conflicting same-reference amount was not flagged: ' + JSON.stringify(response));
          pfisPreflightAssert_(response.recorded === true, 'Incoming conflicting evidence was not retained separately.');
          pfisPreflightAssert_(Array.isArray(response.conflictingTransactionIds) && response.conflictingTransactionIds.indexOf(conflictSeedResponse.transactionId) >= 0,
            'The original conflicting transaction was not identified.');
          var flagged = pfisGetTransaction(conflictSeedResponse.transactionId, false);
          pfisPreflightAssert_(flagged.validationFlag === 'SOURCE_CONFLICT', 'Existing candidate was not flagged SOURCE_CONFLICT.');
          return 'Incoming alert recorded separately; original candidate flagged SOURCE_CONFLICT';
        }, startedAt);
      } else {
        pfisPreflightRecord_(report, 'Same reference with a conflicting amount is preserved and flagged', null,
          'Skipped because conflict-seed SMS insertion failed.', 0);
      }

      pfisPreflightRunCase_(report, 'Confirmed transaction update saves category and purpose', function () {
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'update', transactionId: smsResponse.transactionId,
          category: 'Transport', purpose: 'Staging test purchase for transport',
          actor: 'PFIS_PRELIGHT_TEST', requestId: 'PFIS-TEST-UPDATE-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'Update failed: ' + JSON.stringify(response));
        var stored = pfisGetTransaction(smsResponse.transactionId, false);
        pfisPreflightAssert_(stored.category === 'Transport', 'Updated category was not stored.');
        pfisPreflightAssert_(stored.userNotes === 'Staging test purchase for transport', 'Updated purpose was not stored.');

        var blankPurpose = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'update', transactionId: smsResponse.transactionId, purpose: '',
          actor: 'PFIS_PREFLIGHT_TEST', reason: 'Purpose intentionally left blank',
          requestId: 'PFIS-TEST-UPDATE-BLANK-PURPOSE'
        }), 'POST');
        pfisPreflightAssert_(blankPurpose && blankPurpose.success === true, 'Blank purpose update was rejected: ' + JSON.stringify(blankPurpose));
        stored = pfisGetTransaction(smsResponse.transactionId, false);
        pfisPreflightAssert_(stored.userNotes === '', 'Blank purpose did not clear User Notes.');
        pfisPreflightAssert_(stored.needsReview === false, 'Blank purpose incorrectly created a review requirement.');

        var blankCategory = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'update', transactionId: smsResponse.transactionId, category: '',
          actor: 'PFIS_PREFLIGHT_TEST', reason: 'Unknown category sent by client',
          requestId: 'PFIS-TEST-UPDATE-BLANK-CATEGORY'
        }), 'POST');
        pfisPreflightAssert_(blankCategory && blankCategory.success === true, 'Blank category did not fall back: ' + JSON.stringify(blankCategory));
        stored = pfisGetTransaction(smsResponse.transactionId, false);
        pfisPreflightAssert_(stored.category === 'Miscellaneous', 'Blank update category did not resolve to Miscellaneous.');
        pfisPreflightAssert_(pfisIsDefaultCategoryFallback_(stored.category, stored.ruleApplied),
          'Blank category update did not record default fallback provenance.');
        pfisPreflightAssert_(blankCategory.requiresCategoryClassification === true &&
          blankCategory.isDefaultCategoryFallback === true && blankCategory.needsReview === false,
          'Default fallback must be visible for classification without creating Needs Review.');
        return 'Purpose can be cleared without review; blank Category is saved as active, traceable Miscellaneous fallback';
      }, startedAt);

      if (duplicateResponse && duplicateResponse.transactionId) {
        pfisPreflightRunCase_(report, 'Human duplicate resolution updates review state', function () {
          var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
            action: 'resolveexception', transactionId: duplicateResponse.transactionId,
            resolution: 'CONFIRM_DISTINCT', reason: 'Preflight confirms this represents a separate test transaction',
            actor: 'PFIS_PREFLIGHT_TEST', requestId: 'PFIS-TEST-RESOLVE-001'
          }), 'POST');
          pfisPreflightAssert_(response && response.success === true, 'Exception resolution failed: ' + JSON.stringify(response));
          pfisPreflightAssert_(['EXCEPTION_RESOLVED', 'EXCEPTION_RESOLVED_REVIEW_REMAINS'].indexOf(response.status) >= 0,
            'Unexpected exception status: ' + response.status);

          var oldBudgetOffset = rulesSheet.getRange(2, 23).getValue();
          rulesSheet.getRange(2, 23).setValue(1);
          PFIS_RUNTIME_RULE_CACHE = null;
          var archiveTxn = '01/10/2026 10:03:00|-125.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRARCHIVE99999|NA';
          var archiveText = 'Axis Bank alert reference UTRARCHIVE99999: INR 125.00 debited at Test Merchant on 01/10/2026 10:03:00. Account 1234. Test event C.';
          var candidate = pfisRouteRequest(pfisPreflightParams_(testToken, {
            action: 'ingest', sourceType: 'SMS', txnString: archiveTxn, originalText: archiveText,
            sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-ARCHIVE-CANDIDATE'
          }), 'POST');
          rulesSheet.getRange(2, 23).setValue(oldBudgetOffset);
          PFIS_RUNTIME_RULE_CACHE = null;
          pfisPreflightAssert_(candidate && candidate.success && candidate.status === 'DUPLICATE_CANDIDATE',
            'Archive test candidate was not flagged: ' + JSON.stringify(candidate));
          pfisPreflightAssert_(pfisFindTransactionRow(candidate.transactionId) >= 2,
            'Candidate should be live before explicit archive decision.');
          var archived = pfisRouteRequest(pfisPreflightParams_(testToken, {
            action: 'resolveexception', transactionId: candidate.transactionId,
            resolution: 'CONFIRM_DUPLICATE', duplicateOf: smsResponse.transactionId,
            reason: 'Confirmed same underlying Axis bank payment notification',
            actor: 'PFIS_PREFLIGHT_TEST', requestId: 'PFIS-TEST-CONFIRM-DUPLICATE'
          }), 'POST');
          pfisPreflightAssert_(archived && archived.success && archived.status === 'DUPLICATE_ARCHIVED',
            'Explicit duplicate archive failed: ' + JSON.stringify(archived));
          pfisPreflightAssert_(pfisFindTransactionRow(candidate.transactionId) < 2,
            'Archived duplicate still exists in the active Transaction Log.');
          var archiveRow = pfisFindRowByValue(archiveSheet, 1, candidate.transactionId);
          pfisPreflightAssert_(archiveRow >= 2, 'Confirmed duplicate was not copied to Rejected & Archive Log.');
          pfisPreflightAssert_(pfisHeaderToken(archiveSheet.getRange(1, 40).getDisplayValue()) === 'budgetmonth',
            'Archive helper did not add the missing Budget Month header.');
          pfisPreflightAssert_(pfisHeaderToken(archiveSheet.getRange(1, 41).getDisplayValue()) === 'incomemonth',
            'Archive helper did not add the missing Income Month header.');
          var archivedBudgetMonth = archiveSheet.getRange(archiveRow, 40).getValue();
          pfisPreflightAssert_(Utilities.formatDate(archivedBudgetMonth, PFIS_TIME_ZONE, 'yyyy-MM-dd') === '2026-11-01',
            'Archive operation did not preserve the original November Budget Month.');
          var sources = pfisReadFixedRows(sourceSheet, PFIS_SOURCE_FIELDS.length)
            .map(function (row) { return pfisObjectFromRow(row, PFIS_SOURCE_FIELDS); });
          pfisPreflightAssert_(sources.some(function (source) {
            return source.linkedTxnId === smsResponse.transactionId &&
              pfisString(source.parseStatus).toUpperCase() === 'DUPLICATE_SUPPRESSED' &&
              String(source.notes).indexOf(candidate.transactionId) >= 0;
          }), 'Archived duplicate source evidence was not re-linked to the surviving canonical transaction.');
          return 'Distinct resolution retains the row; confirmed duplicate resolution archives with reason and re-links evidence';
        }, startedAt);
      } else {
        pfisPreflightRecord_(report, 'Human duplicate resolution updates review state', null, 'Skipped because duplicate-candidate setup failed.', 0);
      }

      pfisPreflightRunCase_(report, 'Human rejection archives a transaction, preserves evidence and is idempotent', function () {
        var rejectTxn = '05/10/2026 14:25:00|-551.75|Axis Bank|Savings Account|UPI|expense|PFIS Rejection Test Merchant|PFIS Rejection Test Merchant|UTRREJECT55175|NA';
        var rejectBody = 'PFIS synthetic rejection test: INR 551.75 at PFIS Rejection Test Merchant on 05/10/2026 14:25:00. Ref UTRREJECT55175.';
        var inserted = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: rejectTxn, originalText: rejectBody,
          sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-REJECT-INSERT'
        }), 'POST');
        pfisPreflightAssert_(inserted && inserted.success === true && inserted.transactionId,
          'Synthetic transaction for rejection test was not inserted: ' + JSON.stringify(inserted));
        pfisPreflightAssert_(pfisFindTransactionRow(inserted.transactionId) >= 2,
          'Rejection test target is not in the active Transaction Log.');

        var rejected = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'resolveexception', transactionId: inserted.transactionId,
          resolution: 'REJECT_TRANSACTION',
          reason: 'Synthetic test proves this captured event is unwanted.',
          actor: 'PFIS_PREFLIGHT_TEST', requestId: 'PFIS-TEST-REJECT-ARCHIVE'
        }), 'POST');
        pfisPreflightAssert_(rejected && rejected.success === true && rejected.status === 'TRANSACTION_REJECTED',
          'Human rejection failed: ' + JSON.stringify(rejected));
        pfisPreflightAssert_(pfisFindTransactionRow(inserted.transactionId) < 2,
          'Rejected transaction remains in the active Transaction Log.');

        var archiveRow = pfisFindRowByValue(archiveSheet, 1, inserted.transactionId);
        pfisPreflightAssert_(archiveRow >= 2, 'Rejected transaction was not copied to Rejected & Archive Log.');
        var archived = pfisObjectFromRow(
          archiveSheet.getRange(archiveRow, 1, 1, PFIS_TX_FIELDS.length).getValues()[0], PFIS_TX_FIELDS);
        pfisPreflightAssert_(archived.validationFlag === 'REJECTED' &&
          archived.reviewStatus === 'Rejected' && archived.needsReview === false &&
          String(archived.reviewReason).indexOf('human_rejected:') === 0,
          'Archive row does not contain the final human-rejected state.');

        var rejectedSource = pfisFindSourceById(inserted.sourceId);
        pfisPreflightAssert_(!!rejectedSource && rejectedSource.parseStatus === 'REJECTED' &&
          rejectedSource.archivedFlag === true && rejectedSource.linkedTxnId === inserted.transactionId &&
          rejectedSource.rawBody === rejectBody,
          'Source evidence was deleted, detached or not marked REJECTED.');

        var changes = pfisReadFixedRows(testSpreadsheet.getSheetByName(PFIS_SHEETS.changes), PFIS_CHANGE_FIELDS.length)
          .map(function (row) { return pfisObjectFromRow(row, PFIS_CHANGE_FIELDS); });
        pfisPreflightAssert_(changes.some(function (change) {
          return change.transactionId === inserted.transactionId &&
            change.targetTable === PFIS_SHEETS.archive &&
            change.field === 'Archive Status' && change.newValue === 'REJECTED';
        }), 'Rejection archive decision is missing from Change Log.');

        var repeated = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'resolveexception', transactionId: inserted.transactionId,
          resolution: 'REJECT_TRANSACTION',
          reason: 'Synthetic test proves this captured event is unwanted.',
          actor: 'PFIS_PREFLIGHT_TEST', requestId: 'PFIS-TEST-REJECT-ARCHIVE-REPLAY'
        }), 'POST');
        pfisPreflightAssert_(repeated && repeated.success === true && repeated.status === 'ALREADY_REJECTED',
          'Repeated rejection did not return an idempotent archive result.');
        pfisPreflightAssert_(pfisFindRowByValue(archiveSheet, 1, inserted.transactionId) === archiveRow,
          'Repeated rejection created a second archive row.');

        var replay = pfisReplayResponse(rejectedSource, 'PFIS-TEST-REJECT-SOURCE-REPLAY');
        pfisPreflightAssert_(replay && replay.success === true && replay.status === 'REJECTED' &&
          replay.transaction && replay.transaction.validationFlag === 'REJECTED',
          'Source replay did not remain safely terminal after human rejection.');
        return 'Human rejection archives once, retains and marks original Source Log evidence, writes Change Log audit, and blocks replay reinsertion';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Malformed transaction payload logs parse failure without ledger insertion', function () {
        var before = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: 'not-a-date|bad-amount|Axis Bank',
          originalText: 'PFIS test invalid payload - not a financial alert',
          sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-PARSE-FAIL-001'
        }), 'POST');
        var after = pfisPreflightCountNonblankKeys_(txSheet, 1);
        pfisPreflightAssert_(response && response.status === 'PARSE_FAILED', 'Malformed payload did not return PARSE_FAILED: ' + JSON.stringify(response));
        pfisPreflightAssert_(before === after, 'Malformed payload created a ledger transaction.');
        return 'PARSE_FAILED recorded in Source Log; Transaction Log count unchanged';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Search can sort legacy non-ISO DateTime text', function () {
        var duplicateRow = pfisFindTransactionRow(duplicateResponse && duplicateResponse.transactionId);
        if (duplicateRow >= 2) {
          txSheet.getRange(duplicateRow, 2).setNumberFormat('@').setValue('01/10/2026 10:02:00');
          pfisInvalidateTransactionCache();
        }
        var response = pfisSearchTransactions({ limit: 10 }, 'PFIS-TEST-SEARCH-001');
        pfisPreflightAssert_(response && response.success === true, 'Search failed: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.data && response.data.length >= 2, 'Expected both test transactions in search.');
        pfisPreflightAssert_(response.data.every(function (row) { return !!pfisParseDateValue(row.dateTime); }), 'Search returned an unparseable date.');
        return 'Search completed and all returned dates were parsed';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Configured internal card payment remains internal', function () {
        var parsed = {
          datetime: pfisCreateIndiaDate(2026, 10, 1, 11, 0, 0), amount: -1000,
          bank: 'Axis Bank', accountType: 'Credit Card', instrument: 'Credit Card',
          type: 'card_payment', merchant: 'Axis credit card payment', counterparty: '', refNo: 'CARDTEST1000', balanceAfter: ''
        };
        var rule = pfisEmptyRuleResult();
        rule.category = 'Bills & subscription'; rule.typeOverride = 'card_payment'; rule.notes = 'Monthly card bill settlement';
        var config = { account: 'AXIS_CC', cardName: 'Test Card', instrument: 'Credit Card', isInternal: true, ambiguous: false, unresolved: false };
        var built = pfisBuildTransaction(parsed, { originalText: 'synthetic card-payment test' }, 'SMS', 'PFIS-TEST-CARD-1', 'SRC-TEST-CARD-1', 'hash', rule, config, '', false);
        pfisPreflightAssert_(built.isInternalTransfer === true, 'Configured internal card payment was not marked internal.');
        pfisPreflightAssert_(built.type === 'card_payment', 'Card-payment type changed unexpectedly.');
        return 'card_payment + Is Internal=true -> isInternalTransfer=true';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Blank checkbox cleanup clears only default FALSE values', function () {
        [13, 14, 15, 36, 37].forEach(function (col) { txSheet.getRange(20, col).setValue(false); });
        var beforeTxCount = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var cleanup = pfisCleanupBlankTransactionCheckboxDefaults();
        pfisPreflightAssert_(cleanup && cleanup.success === true, 'Cleanup routine did not succeed: ' + JSON.stringify(cleanup));
        pfisPreflightAssert_(cleanup.cellsCleared === 5, 'Expected exactly 5 default checkbox values cleared, got ' + cleanup.cellsCleared + '.');
        [13, 14, 15, 36, 37].forEach(function (col) {
          pfisPreflightAssert_(txSheet.getRange(20, col).getValue() === '', 'Checkbox default was not cleared from column ' + col + '.');
        });
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === beforeTxCount, 'Cleanup changed transaction IDs.');
        pfisPreflightAssert_(txSheet.getRange(2, 1).getValue() !== '', 'Cleanup touched a keyed transaction.');
        return 'Five FALSE defaults cleared on empty row 20; keyed transaction rows preserved';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Unhandled ingestion exception is sheet-logged and retryable', function () {
        var diagnosticText = 'PFIS PREFLIGHT DIAGNOSTIC ONLY ' + Utilities.getUuid();
        var beforeTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var beforeSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var requestId = 'PFIS-TEST-ERROR-LOG-001';
        var logged = pfisLogUnhandledRequestError({
          action: 'ingest', sourceType: 'SMS', originalText: diagnosticText,
          sender: 'PFIS PREFLIGHT', txnString: 'not-run'
        }, 'ingest', requestId, new Error('SIMULATED_PREFLIGHT_ERROR'));
        pfisPreflightAssert_(logged && logged.sourceLogLogged === true, 'Diagnostic was not recorded in Source Log: ' + JSON.stringify(logged));
        pfisPreflightAssert_(logged.changeLogLogged === true, 'Diagnostic was not recorded in Change Log: ' + JSON.stringify(logged));
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === beforeTransactions, 'Diagnostic test created a transaction.');
        pfisPreflightAssert_(pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-') === beforeSources + 1, 'Expected one diagnostic Source Log row.');
        var hash = pfisComputeSourceHash('SMS', diagnosticText);
        pfisPreflightAssert_(pfisFindSourceByHash(hash, 'SMS', '', false, false) === null, 'SERVER_ERROR row incorrectly blocked a retry.');
        var expectedChangeId = 'CHG-' + pfisComputeHash('request-server-error:' + requestId).substring(0, 16);
        pfisPreflightAssert_(pfisFindRowByValue(testSpreadsheet.getSheetByName(PFIS_SHEETS.changes), 1, expectedChangeId) >= 2,
          'System error audit entry was not found in Change Log.');
        return 'Error written to Source Log and Change Log; no transaction inserted; retry lookup remains available';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Unmatched transaction requests purpose without creating an integrity-review blocker', function () {
        var suggestionTxnString = '02/10/2026 10:00:00|-126.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRPREFILL126|';
        var suggestionBody = 'PFIS synthetic purchase for purpose-prefill test: INR 126 at Test Merchant on 02/10/2026 10:00:00. Ref UTRPREFILL126.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: suggestionTxnString,
          originalText: suggestionBody, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-PURPOSE-PREFILL-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'Suggestion test transaction failed to insert: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.requiresPurpose === true, 'Merchant-specific rule mismatch should request Purpose.');
        pfisPreflightAssert_(response.nextAction === 'ASK_PURPOSE', 'Merchant-only fallback should ask Purpose: ' + response.nextAction);
        pfisPreflightAssert_(response.purposePromptReason === 'MERCHANT_RULE_VARIANCE',
          'Backend did not explain why Purpose was requested.');
        pfisPreflightAssert_(response.purposeSuggestion === '',
          'Purpose collection must not fabricate a default answer.');
        pfisPreflightAssert_(Array.isArray(response.purposeExamples) && response.purposeExamples.length === 0,
          'No exact merchant/type history should be returned when none exists.');
        pfisPreflightAssert_(response.transaction && response.transaction.userNotes === '',
          'Optional purpose must remain blank unless the user supplied it.');

        var queueResponse = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'getneedsenrichment', limit: 50, requestId: 'PFIS-TEST-PURPOSE-PREFILL-QUEUE-001'
        }), 'POST');
        pfisPreflightAssert_(queueResponse && queueResponse.success === true, 'getneedsenrichment failed: ' + JSON.stringify(queueResponse));
        var queued = (queueResponse.data || []).filter(function (item) { return item.transactionId === response.transactionId; })[0];
        pfisPreflightAssert_(!queued, 'A purpose-only gap should not appear in the required enrichment queue.');
        return 'Merchant-rule variance prompts the user; blank Purpose remains blank and does not create an integrity-review blocker';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Purpose suggestion is explicitly blank when no history matches', function () {
        var txn = '03/10/2026 11:00:00|-127.00|Axis Bank|Savings Account|UPI|expense|Never Before Merchant|Never Before Merchant|UTRNOPURPOSEHISTORY|';
        var body = 'PFIS synthetic purchase at Never Before Merchant, INR 127, reference UTRNOPURPOSEHISTORY.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: txn, originalText: body,
          sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-PURPOSE-NO-HISTORY-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'No-history test transaction failed: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.requiresPurpose === true, 'An unmatched expense should require Purpose.');
        pfisPreflightAssert_(response.nextAction === 'CLASSIFY_CATEGORY',
          'Category classification should happen before purpose collection: ' + response.nextAction);
        pfisPreflightAssert_(Object.prototype.hasOwnProperty.call(response, 'purposeSuggestion') && response.purposeSuggestion === '',
          'An optional purpose should not fabricate a default.');
        pfisPreflightAssert_(Array.isArray(response.purposeExamples) && response.purposeExamples.length === 0,
          'No purpose examples should be returned when no historical purpose exists.');
        var categoryUpdate = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'update', transactionId: response.transactionId, category: 'Shopping',
          actor: 'PFIS_PREFLIGHT_TEST', reason: 'Human classified unmatched merchant transaction',
          requestId: 'PFIS-TEST-PURPOSE-NO-HISTORY-CATEGORY'
        }), 'POST');
        pfisPreflightAssert_(categoryUpdate && categoryUpdate.success === true &&
          categoryUpdate.nextAction === 'ASK_PURPOSE',
          'After category classification, unmatched expense should ask Purpose: ' + JSON.stringify(categoryUpdate));
        return 'Unknown merchant is classified first, then prompts for a human Purpose; no amount threshold';
      }, startedAt);

      pfisPreflightRunCase_(report, 'Default Miscellaneous fallback is traceable and remains classification-only', function () {
        var parsed = {
          datetime: pfisCreateIndiaDate(2026, 10, 5, 12, 0, 0), datePrecision: 'DATETIME',
          amount: -51.25, bank: 'Axis Bank', accountType: 'Savings Account',
          instrument: 'UPI', type: 'expense', merchant: 'PFIS Unmapped Category Merchant',
          counterparty: 'PFIS Unmapped Category Merchant', refNo: 'UTRDEFAULTMISC051', balanceAfter: ''
        };
        var config = {
          account: 'AXIS_SAVINGS', cardName: '', instrument: 'UPI', isInternal: false,
          ambiguous: false, unresolved: false
        };
        var built = pfisBuildTransaction(parsed, { originalText: 'Synthetic unmapped category test' },
          'SMS', 'PFIS-TEST-MISC-FALLBACK', 'SRC-PFIS-TEST-MISC-FALLBACK', 'synthetic-hash',
          pfisEmptyRuleResult(), config, '', false);
        pfisPreflightAssert_(built.category === 'Miscellaneous', 'Active Miscellaneous fallback was not assigned.');
        pfisPreflightAssert_(pfisIsDefaultCategoryFallback_(built.category, built.ruleApplied),
          'Default category fallback provenance was not stored in Rule Applied.');
        pfisPreflightAssert_(built.needsReview === false, 'Fallback alone must not create financial-integrity review.');
        var state = pfisGetEnrichmentState(built.category, built.userNotes, pfisGetCategoryList(),
          built.merchant, built.ruleApplied);
        pfisPreflightAssert_(state.requiresCategoryClassification === true &&
          state.isDefaultCategoryFallback === true && state.requiresHumanReview === false,
          'Default fallback must be classifiable later without blocking the transaction.');
        pfisAppendTransaction(built, 'Synthetic default-category fallback test');
        var queued = pfisGetNeedsEnrichment(100).filter(function (item) {
          return item.transactionId === built.transactionId;
        })[0];
        pfisPreflightAssert_(!!queued && queued.isDefaultCategoryFallback === true &&
          queued.classificationReason === 'DEFAULT_FALLBACK',
          'Default fallback was not exposed in getneedsenrichment.');
        var corrected = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'update', transactionId: built.transactionId, category: 'Transport',
          actor: 'PFIS_PREFLIGHT_TEST', reason: 'Human selected the correct category',
          requestId: 'PFIS-TEST-MISC-FALLBACK-CORRECT'
        }), 'POST');
        pfisPreflightAssert_(corrected && corrected.success === true, 'Fallback category correction failed.');
        var correctedTxn = pfisGetTransaction(built.transactionId, false);
        pfisPreflightAssert_(correctedTxn.category === 'Transport' &&
          !pfisIsDefaultCategoryFallback_(correctedTxn.category, correctedTxn.ruleApplied),
          'Explicit category selection did not clear fallback provenance.');
        pfisPreflightAssert_(corrected.nextAction === 'ASK_PURPOSE',
          'After category classification, the unmatched expense should request Purpose: ' + corrected.nextAction);
        return 'Default fallback is classified first, then human Purpose is requested; neither step creates an integrity-review blocker';
      }, startedAt);

      pfisPreflightRunCase_(report, 'End-to-end transaction-specific rule miss asks for purpose', function () {
        var txn = '04/10/2026 12:00:00|-50.00|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRFALLBACK050|NA';
        var body = 'PFIS synthetic payment INR 50 to Test Merchant on 04/10/2026 12:00:00. Reference UTRFALLBACK050.';
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: txn, originalText: body,
          sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-MERCHANT-CATEGORY-FALLBACK-001'
        }), 'POST');
        pfisPreflightAssert_(response && response.success === true, 'Fallback transaction failed to insert: ' + JSON.stringify(response));
        pfisPreflightAssert_(response.transaction && response.transaction.category === 'Food & Dining',
          'Merchant category was not assigned during insertion: ' + JSON.stringify(response.transaction));
        pfisPreflightAssert_(response.transaction.userNotes === '',
          'A purpose was inherited despite the amount rule not matching.');
        pfisPreflightAssert_(response.transaction.ruleType === 'MERCHANT_CATEGORY_FALLBACK',
          'Insertion did not report merchant-category fallback.');
        pfisPreflightAssert_(response.nextAction === 'ASK_PURPOSE',
          'Transaction-specific rule miss should ask for purpose: ' + response.nextAction);
        pfisPreflightAssert_(response.requiresPurpose === true,
          'Backend did not mark the merchant-rule variance purpose as required.');
        pfisPreflightAssert_(response.purposeQuestion.indexOf('different') >= 0 || response.purposeQuestion.indexOf('specific configured rule') >= 0,
          'Backend purpose question does not explain the rule mismatch.');
        pfisPreflightAssert_(response.needsReview === false,
          'Missing purpose should not mark the transaction for review.');
        return 'Insertion retained merchant category, asked the user what the different transaction was for, and kept Needs Review false';
      }, startedAt);

      pfisPreflightRunCase_(report, 'isReviewNeeded contract validates types, persists review, exposes queue and supports audited acknowledgement', function () {
        var beforeTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var beforeSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var sampleTxn = '02/10/2026 13:00:00|-333.21|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRREVIEWFALSE333|NA';
        var sampleBody = 'PFIS review flag false-path test: INR 333.21 at Test Merchant on 02/10/2026 13:00:00. Ref UTRREVIEWFALSE333.';

        var invalidStringFlag = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: sampleTxn, originalText: sampleBody,
          isReviewNeeded: 'true', requestId: 'PFIS-TEST-REVIEW-INVALID-STRING'
        }), 'POST');
        pfisPreflightAssert_(invalidStringFlag.error === 'INVALID_REVIEW_FLAG',
          'String "true" was not rejected as a non-boolean review flag: ' + JSON.stringify(invalidStringFlag));

        var deprecatedDeviceFlag = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: sampleTxn, originalText: sampleBody,
          deviceLocked: true, requestId: 'PFIS-TEST-REVIEW-DEVICE-LOCKED'
        }), 'POST');
        pfisPreflightAssert_(deprecatedDeviceFlag.error === 'UNSUPPORTED_DEVICE_STATE_FIELD',
          'Deprecated deviceLocked field was not rejected: ' + JSON.stringify(deprecatedDeviceFlag));

        var flagOnRead = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'health', isReviewNeeded: true, requestId: 'PFIS-TEST-REVIEW-FLAG-ON-READ'
        }), 'POST');
        pfisPreflightAssert_(flagOnRead.error === 'REVIEW_FLAG_NOT_ALLOWED_FOR_ACTION',
          'Review flag was silently accepted on a read-only action: ' + JSON.stringify(flagOnRead));

        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === beforeTransactions,
          'Invalid/deprecated contract requests wrote a transaction.');
        pfisPreflightAssert_(pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-') === beforeSources,
          'Invalid/deprecated contract requests wrote a source row.');

        var falseResponse = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: sampleTxn, originalText: sampleBody,
          isReviewNeeded: false, requestId: 'PFIS-TEST-REVIEW-FALSE'
        }), 'POST');
        pfisPreflightAssert_(falseResponse && falseResponse.success === true && falseResponse.status === 'ACCEPTED',
          'Explicit false request did not ingest normally: ' + JSON.stringify(falseResponse));
        pfisPreflightAssert_(falseResponse.nextAction === 'SHOW_RECEIPT' &&
          falseResponse.transaction.needsReview === false && falseResponse.transaction.reviewReason === '',
          'isReviewNeeded=false unexpectedly created a review case.');

        var reviewTxn = '02/10/2026 13:10:00|-334.22|Axis Bank|Savings Account|UPI|expense|Test Merchant|Test Merchant|UTRREVIEWTRUE334|NA';
        var reviewBody = 'PFIS review flag true-path test: INR 334.22 at Test Merchant on 02/10/2026 13:10:00. Ref UTRREVIEWTRUE334.';
        var reviewResponse = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: reviewTxn, originalText: reviewBody,
          isReviewNeeded: true, requestId: 'PFIS-TEST-REVIEW-TRUE'
        }), 'POST');
        pfisPreflightAssert_(reviewResponse && reviewResponse.success === true && reviewResponse.status === 'ACCEPTED',
          'Review-request transaction did not ingest: ' + JSON.stringify(reviewResponse));
        pfisPreflightAssert_(reviewResponse.nextAction === 'REVIEW' && reviewResponse.needsReview === true &&
          reviewResponse.reviewRequestStatus === 'APPLIED',
          'Client request did not route to REVIEW: ' + JSON.stringify(reviewResponse));
        pfisPreflightAssert_(reviewResponse.transaction.needsReview === true &&
          reviewResponse.transaction.reviewStatus === 'Pending' &&
          reviewResponse.transaction.reviewReason === 'client_requested_review' &&
          reviewResponse.transaction.validationFlag === 'NEEDS_REVIEW',
          'Transaction Log review state was not persisted consistently.');

        var pending = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'getpendingreview', limit: 100, requestId: 'PFIS-TEST-REVIEW-PENDING-QUEUE'
        }), 'POST');
        pfisPreflightAssert_((pending.data || []).some(function (item) {
          return item.transactionId === reviewResponse.transactionId &&
            item.reviewReason === 'client_requested_review';
        }), 'Client-requested review was not visible in getpendingreview.');

        var replayCounts = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var sourceCounts = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var replay = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: reviewTxn, originalText: reviewBody,
          isReviewNeeded: true, requestId: 'PFIS-TEST-REVIEW-TRUE-REPLAY'
        }), 'POST');
        pfisPreflightAssert_(replay && replay.success === true && replay.status === 'IDEMPOTENT_REPLAY' &&
          replay.nextAction === 'REVIEW',
          'Review intent did not survive exact replay: ' + JSON.stringify(replay));
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === replayCounts &&
          pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-') === sourceCounts,
          'Exact replay inserted duplicate transaction/source rows.');

        var acknowledged = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'resolveexception', transactionId: reviewResponse.transactionId,
          resolution: 'ACKNOWLEDGE_REVIEW',
          reason: 'Reviewer checked the original source and confirmed the transaction details.',
          actor: 'PFIS TEST REVIEWER', requestId: 'PFIS-TEST-REVIEW-ACK'
        }), 'POST');
        pfisPreflightAssert_(acknowledged && acknowledged.success === true && acknowledged.status === 'REVIEW_ACKNOWLEDGED',
          'Human acknowledgement failed: ' + JSON.stringify(acknowledged));
        pfisPreflightAssert_(acknowledged.needsReview === false &&
          acknowledged.transaction.reviewStatus === 'Approved' &&
          acknowledged.transaction.reviewReason === '' &&
          acknowledged.transaction.validationFlag === 'VALID',
          'Review acknowledgement did not return the row to a clean approved state.');

        var changeRows = pfisReadFixedRows(testSpreadsheet.getSheetByName(PFIS_SHEETS.changes), PFIS_CHANGE_FIELDS.length)
          .map(function (row) { return pfisObjectFromRow(row, PFIS_CHANGE_FIELDS); });
        pfisPreflightAssert_(changeRows.some(function (change) {
          return change.transactionId === reviewResponse.transactionId &&
            change.field === 'Review Status' && change.newValue === 'Approved' &&
            change.actor === 'PFIS TEST REVIEWER';
        }), 'Review acknowledgement was not captured in Change Log.');
        pfisPreflightAssert_(PFIS_TX_FIELDS.length === 29,
          'The client review contract must not add or shift the canonical A:AC schema.');
        return 'Strict boolean enforced; false is non-blocking; true persisted as Pending and survived replay; human acknowledgement audited; A:AC unchanged';
      }, startedAt);

      pfisPreflightRunCase_(report, 'PARSE_FAILED source requested for review appears in the pending queue without a ledger row', function () {
        var beforeTransactions = pfisPreflightCountNonblankKeys_(txSheet, 1);
        var beforeSources = pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-');
        var response = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'ingest', sourceType: 'SMS', txnString: 'invalid-review-only-payload',
          originalText: 'PFIS synthetic source-only review case with unparseable transaction facts.',
          isReviewNeeded: true, sender: 'PFIS TEST SMS', requestId: 'PFIS-TEST-REVIEW-PARSE-FAILED'
        }), 'POST');
        pfisPreflightAssert_(response && response.status === 'PARSE_FAILED' &&
          response.reviewRequestStatus === 'SOURCE_ONLY' && !response.transactionId,
          'Parse failure was incorrectly represented as a ledger transaction: ' + JSON.stringify(response));
        pfisPreflightAssert_(pfisPreflightCountNonblankKeys_(txSheet, 1) === beforeTransactions,
          'Unparseable alert created a canonical transaction.');
        pfisPreflightAssert_(pfisPreflightCountPrefixedKeys_(sourceSheet, 1, 'SRC-') === beforeSources + 1,
          'Unparseable alert was not retained as source evidence.');
        var pending = pfisRouteRequest(pfisPreflightParams_(testToken, {
          action: 'getpendingreview', limit: 100, requestId: 'PFIS-TEST-REVIEW-PARSE-QUEUE'
        }), 'POST');
        pfisPreflightAssert_((pending.data || []).some(function (item) {
          return item.sourceId === response.sourceId && item.kind === 'source_parse_failure';
        }), 'PARSE_FAILED source was not exposed in the pending review queue.');
        return 'Unparseable alert remains source-only, never becomes a fake ledger row, and is visible in pending review';
      }, startedAt);
    } else {
      report.syntheticIntegration.status = 'BLOCKED_AFTER_SMS_INSERTION_FAILURE';
      pfisPreflightRecord_(report, 'Remaining end-to-end workflow', null, 'Skipped because the initial SMS insert failed; no further dependent writes were attempted.', 0);
    }

    report.syntheticIntegration.status = report.tests.some(function (t) {
      return t.status === 'FAIL' && /^Synthetic|^Checkbox|^Partially|^End-to-end|^Legacy|^Delayed|^Exact|^Same-channel exact|^Replay of a suppressed|^Similar|^Cross-channel|^Confirmed|^Human|^Malformed|^Search|^Configured internal|^Merchant rules and Config|^Historical card-payment reclassification|^Blank checkbox cleanup|^Gemini Purpose|^Purpose suggestion|^End-to-end unmatched amount|^Auto Purpose T header|^Different amount reuses|^Conflicting merchant category|^isReviewNeeded contract|^PARSE_FAILED source requested/.test(t.name);
    }) ? 'FAILED' : 'COMPLETED';
  } catch (error) {
    if (error && error.code === 'PFIS_PREFLIGHT_SAFE_STOP') {
      report.stoppedEarly = true;
      report.stopReason = 'Safe runtime budget reached; remaining tests were not started so cleanup could run.';
      report.syntheticIntegration.status = report.syntheticIntegration.status === 'NOT_STARTED' ? 'NOT_STARTED' : 'STOPPED_EARLY';
      pfisPreflightRecord_(report, 'Runtime budget guard', null, report.stopReason, 0);
    } else {
      report.fatalError = String(error && error.stack ? error.stack : error);
      pfisPreflightRecord_(report, 'Harness setup / fatal error', false, String(error && error.message ? error.message : error), 0);
    }
  } finally {
    report.cleanup.attempted = !!tempSpreadsheetId;
    PFIS_RUNTIME_SPREADSHEET_OVERRIDE_ID = originalOverride;
    pfisPreflightResetEngineCaches_();
    if (tempSpreadsheetId) {
      try {
        DriveApp.getFileById(tempSpreadsheetId).setTrashed(true);
        report.cleanup.success = true;
        report.cleanup.message = 'Temporary synthetic spreadsheet was moved to Trash.';
      } catch (cleanupError) {
        report.cleanup.success = false;
        report.cleanup.temporarySpreadsheetId = tempSpreadsheetId;
        report.cleanup.message = 'Could not trash temporary spreadsheet automatically. Manually trash file: ' + tempSpreadsheetName + ' (' + tempSpreadsheetId + '). Error: ' + cleanupError;
      }
    } else {
      report.cleanup.success = true;
      report.cleanup.message = 'No temporary spreadsheet was created.';
    }
  }

  report.finishedAt = new Date().toISOString();
  report.durationMs = Date.now() - startedAt;
  report.passed = report.tests.filter(function (test) { return test.status === 'PASS'; }).length;
  report.failed = report.tests.filter(function (test) { return test.status === 'FAIL'; }).length;
  report.skipped = report.tests.filter(function (test) { return test.status === 'SKIP'; }).length;

  var liveSchemaOk = report.productionSpreadsheet.status === 'SCHEMA_OK_READ_ONLY';
  var testsPassed = report.failed === 0 && !report.stoppedEarly && report.syntheticIntegration.status === 'COMPLETED';
  report.overallStatus = !testsPassed ? 'FAILED_OR_INCOMPLETE' :
    (liveSchemaOk ? 'PREFLIGHT_PASSED_STAGING_AND_LIVE_SCHEMA' : 'STAGING_PASSED_LIVE_SCHEMA_NOT_VERIFIED');
  report.productionWritePerformed = false;
  report.note = 'A pass means the engine passed this bounded synthetic suite and (if available) the live header/layout check. It does not replace a human-reviewed first production transaction.';
  Logger.log('PFIS_PREFLIGHT_REPORT\n' + JSON.stringify(report, null, 2));
  return report;
}

function pfisPreflightSetupWorkbook_(spreadsheet) {
  var first = spreadsheet.getSheets()[0];
  first.setName(PFIS_SHEETS.transactions);
  var txHeaders = PFIS_TX_HEADERS.concat(PFIS_LEGACY_TX_HEADERS)
    .concat(['Flow Direction', 'Audit Trail', 'Budget Month', 'Income Month']);
  var sourceHeaders = PFIS_SOURCE_HEADERS.slice();
  var changeHeaders = PFIS_CHANGE_HEADERS.slice();
  var ruleHeaders = PFIS_RULE_HEADERS.concat(PFIS_RULE_OPTIONAL_HEADERS);
  var configHeaders = PFIS_CONFIG_HEADERS.concat([PFIS_CONFIG_TEXT_PATTERN_HEADER]);
  var categoryHeaders = PFIS_CATEGORY_HEADERS.slice();

  pfisPreflightWriteHeaders_(first, txHeaders);
  pfisPreflightWriteHeaders_(spreadsheet.insertSheet(PFIS_SHEETS.sources), sourceHeaders);
  pfisPreflightWriteHeaders_(spreadsheet.insertSheet(PFIS_SHEETS.changes), changeHeaders);
  var rulesSheet = spreadsheet.insertSheet(PFIS_SHEETS.rules);
  pfisPreflightWriteHeaders_(rulesSheet, ruleHeaders);
  // T:W are independent optional rule extensions.
  rulesSheet.getRange(1, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(PFIS_RULE_AUTO_PURPOSE_HEADER);
  rulesSheet.getRange(1, PFIS_RULE_PURPOSE_TRIGGER_COLUMN, 1, 3).setValues([[
    PFIS_RULE_PURPOSE_TRIGGER_HEADER, PFIS_RULE_CALENDAR_SCOPE_HEADER, 'Budget Month Offset'
  ]]);
  var configSheet = spreadsheet.insertSheet(PFIS_SHEETS.config);
  pfisPreflightWriteHeaders_(configSheet, configHeaders);
  var categoriesSheet = spreadsheet.insertSheet(PFIS_SHEETS.categories);
  pfisPreflightWriteHeaders_(categoriesSheet, categoryHeaders);
  var archiveSheet = spreadsheet.insertSheet('Rejected & Archive Log');
  // Mimic the current production archive tab, which stops at AM and lacks
  // Budget Month / Income Month even though the ledger has those fields.
  var archiveHeaders = PFIS_TX_HEADERS.concat(PFIS_LEGACY_TX_HEADERS)
    .concat(['Flow Direction', 'Audit Trail']);
  pfisPreflightWriteHeaders_(archiveSheet, archiveHeaders);
  var holidaySheet = spreadsheet.insertSheet(PFIS_HOLIDAY_CALENDAR_SHEET);
  pfisPreflightWriteHeaders_(holidaySheet, ['Date', 'Calendar Scope', 'Is Working Day', 'Description']);
  var purposeQueueSheet = spreadsheet.insertSheet(PFIS_PURPOSE_REVIEW_SHEET);
  pfisPreflightWriteHeaders_(purposeQueueSheet, PFIS_PURPOSE_REVIEW_HEADERS);

  // One deterministic, explicitly synthetic Rule row. N:S match the optional extension contract.
  rulesSheet.getRange(2, 1, 1, ruleHeaders.length).setValues([[
    true, 'AMOUNT+MERCHANT', 125, 'Test Merchant', 'Food & Dining',
    'Test Merchant', 'Test purchase', 0, false, 'expense', '', '', 1,
    'TEST-RULE', 'preflight', '', false, 0.95, 'Test purpose'
  ]]);
  rulesSheet.getRange(2, PFIS_RULE_AUTO_PURPOSE_COLUMN).setValue(false);
  // Explicit text identity avoids account/card guessing during the test.
  configSheet.getRange(2, 1, 1, configHeaders.length).setValues([[
    'Axis Bank', 'Savings Account', '', '', 'AXIS_SAVINGS', '', 'UPI', false, 1, 'Test Merchant'
  ]]);
  categoriesSheet.getRange(2, 1, 4, 2).setValues([
    ['Food & Dining', true], ['Transport', true], ['Bills & subscription', true], ['Miscellaneous', true]
  ]);
  SpreadsheetApp.flush();
}

function pfisPreflightWriteHeaders_(sheet, headers) {
  if (sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}

function pfisPreflightParams_(token, values) {
  var params = Object.assign({}, values || {});
  if (token) params.token = token;
  if (!params.requestId) params.requestId = 'PFIS-PREFLIGHT-' + Utilities.getUuid();
  return params;
}

function pfisPreflightRunCase_(report, name, callback, startedAt) {
  pfisPreflightCheckBudget_(startedAt);
  var caseStarted = Date.now();
  try {
    var details = callback();
    pfisPreflightRecord_(report, name, true, details, Date.now() - caseStarted);
    pfisPreflightCheckBudget_(startedAt);
    return details;
  } catch (error) {
    if (error && error.code === 'PFIS_PREFLIGHT_SAFE_STOP') throw error;
    pfisPreflightRecord_(report, name, false, String(error && error.message ? error.message : error), Date.now() - caseStarted);
    return null;
  }
}

function pfisPreflightAssert_(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed.');
}

function pfisPreflightRecord_(report, name, passed, details, durationMs) {
  report.tests.push({
    name: name,
    status: passed === true ? 'PASS' : (passed === false ? 'FAIL' : 'SKIP'),
    details: details === undefined || details === null ? '' : (typeof details === 'string' ? details : JSON.stringify(details)),
    durationMs: durationMs || 0
  });
}

function pfisPreflightCheckBudget_(startedAt) {
  if (Date.now() - startedAt >= PFIS_PREFLIGHT_MAX_RUNTIME_MS - PFIS_PREFLIGHT_CLEANUP_RESERVE_MS) {
    var error = new Error('Safe runtime budget reached; stop before further test cases and clean up.');
    error.code = 'PFIS_PREFLIGHT_SAFE_STOP';
    throw error;
  }
}

function pfisPreflightResetEngineCaches_() {
  PFIS_RUNTIME_SPREADSHEET_CACHE_ID = '';
  PFIS_RUNTIME_SPREADSHEET_CACHE = null;
  PFIS_RUNTIME_SOURCE_CACHE = null;
  PFIS_RUNTIME_TRANSACTION_CACHE = null;
  PFIS_RUNTIME_CATEGORY_CACHE = null;
  PFIS_RUNTIME_RULE_CACHE = null;
  PFIS_RUNTIME_CONFIG_CACHE = null;
  PFIS_PERF_CONTEXT = null;
}

function pfisPreflightCountNonblankKeys_(sheet, column) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  return sheet.getRange(2, column, lastRow - 1, 1).getValues().filter(function (row) {
    return pfisString(row[0]) !== '';
  }).length;
}

function pfisPreflightCountPrefixedKeys_(sheet, column, prefix) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  return sheet.getRange(2, column, lastRow - 1, 1).getValues().filter(function (row) {
    return pfisString(row[0]).indexOf(prefix) === 0;
  }).length;
}
