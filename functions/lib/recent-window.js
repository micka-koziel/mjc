/**
 * Sélection des e-mails à résumer (summarizeRecentEmails) : boîte de
 * réception seulement, hors e-mails déjà triés dans l'application et hors
 * notifications Sellsy et des e-mails de l'eshop (ils ont leur propre résumé
 * sur l'accueil).
 * Pur, testé.
 *
 * @param {object[]} docs messages ({id, labels, triaged_at, subject, …})
 * @param {{max?: number}} [opts]
 * @return {object[] & {excludedTriaged: number, excludedSales: number}}
 */
const {isDigestedMail} = require("./sales-notifications");

function recentWindowMessages(docs = [], {max = 50} = {}) {
  const out = [];
  let excludedTriaged = 0;
  let excludedSales = 0;
  for (const d of docs) {
    const labels = Array.isArray(d.labels) ? d.labels : [];
    if (!labels.includes("INBOX")) continue;
    if (d.triaged_at) {
      excludedTriaged += 1;
      continue;
    }
    if (isDigestedMail(d)) {
      excludedSales += 1;
      continue;
    }
    if (out.length < max) out.push(d);
  }
  return Object.assign(out, {excludedTriaged, excludedSales});
}

module.exports = {recentWindowMessages};
