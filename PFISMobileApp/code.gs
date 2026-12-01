/**
 * Serves the PFIS Next-Generation Personal Financial Intelligence Platform (v4.0.0).
 * Enforces owner authorization and issues a per-session ticket for google.script.run calls.
 *
 * Deployment requirement: Execute as "Me" | Who has access "Only myself".
 *
 * @param {Object} e - The HTTP GET event parameter.
 * @returns {GoogleAppsScript.HTML.HtmlOutput} The rendered responsive HTML page.
 */
function doGet(e) {
  const reqId = Utilities.getUuid().slice(0, 8);
  if (e && e.parameter && !e.parameter.viewMode) e.parameter.viewMode = 'budget_month';
  try {
    pfisLog_('INFO', 'doGet', reqId, 'PFIS Financial Intelligence Platform v4.0.0 GET request received.');
    assertOwnerAccess_();

    const template = HtmlService.createTemplateFromFile('Index');
    template.sessionTicket = issueSessionTicket_();

    return template
      .evaluate()
      .setTitle('PFIS — Personal Financial Intelligence')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover');
  } catch (err) {
    pfisLog_('ERROR', 'doGet', reqId, 'Failed to render PFIS web app', {
      error: safeErrorMessage_(err)
    });
    const safeMsg = String(safeErrorMessage_(err))
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return HtmlService.createHtmlOutput(
      '<!DOCTYPE html><html><body style="font-family:sans-serif;background:#070B14;color:#F8FAFC;padding:24px;">' +
      '<h2>Access or Load Error</h2>' +
      '<p>' + safeMsg + '</p>' +
      '<p style="color:#94A3B8;font-size:12px;">Ref: ' + reqId + '</p>' +
      '</body></html>'
    )
      .setTitle('PFIS — Error')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  }
}
