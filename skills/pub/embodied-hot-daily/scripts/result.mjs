export function classify(output) {
  return ({published:'PUBLISHED',already_published:'ALREADY_PUBLISHED',deferred_budget:'DEFERRED_BUDGET',busy:'BUSY'})[output?.status] ?? 'INCOMPLETE';
}
export function verifyPublication(output, edition, receipts, page, html, startedAt, expectedVersion) {
  const failures=[];
  if (!edition || edition.date!==output.date || new Date(edition.created_at)<new Date(startedAt)) failures.push('edition_missing_or_old');
  const ids=output.receipts;
  if (!Array.isArray(ids) || ids.length!==2 || new Set(ids.map(String)).size!==2) failures.push('invalid_output_receipts');
  if (JSON.stringify((edition?.receipt_ids??[]).map(String).sort())!==JSON.stringify((ids??[]).map(String).sort())) failures.push('edition_receipts_mismatch');
  if (receipts.length!==2 || !receipts.every(r=>ids?.map(String).includes(String(r.id)) && r.status==='completed' && r.prompt_version===expectedVersion)) failures.push('receipts_not_completed_for_current_prompt');
  if (!edition?.document?.reviewAudit || !edition?.document?.knowledge?.pages?.length) failures.push('review_or_knowledge_missing');
  if (page?.state!=='ready' || page.report?.date!==output.date || page.report?.title!==edition?.title || page.report?.knowledge?.version!==edition?.document?.knowledge?.version) failures.push('reader_api_mismatch');
  const escaped=String(edition?.title??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#x27;');
  if (!html.includes(escaped)) failures.push('reader_html_missing_title');
  return failures;
}
