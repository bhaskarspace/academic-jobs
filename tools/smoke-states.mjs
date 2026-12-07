// Status-page states for tools/smoke.mjs (kept apart so tests can import it: smoke.mjs runs on import).
// One bad run warns, whatever went wrong: a failed fetch ("Warning"), or a page that answered with nothing or much less
// than before ("Returned nothing", "Suspect drop": the previous items are kept). Several in a row fail ("Failed",
// "No items for N runs"); see site/status.js. (2026-12-05: one zero-item run of nit-meghalaya-jobs failed the check.)
const ONE_BAD_RUN = /^(Warning|Returned nothing|Suspect drop)$/;
export function sortStates(ids, states) {
  const fine = (st) => /^(OK|Link-out|Backfilling, \d+ waiting)$/.test(st ?? '');
  return { bad: ids.filter((id) => !fine(states[id]) && !ONE_BAD_RUN.test(states[id] ?? '')), warned: ids.filter((id) => ONE_BAD_RUN.test(states[id] ?? '')) };
}
