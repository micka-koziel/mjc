/**
 * Notifications Sellsy de l'équipe commerciale, côté fonctions.
 *
 * - isSellsyNotification : exclues de l'analyse IA (structurées, inutile de
 *   payer une analyse) et du résumé des 12 dernières heures (elles ont leur
 *   propre résumé « Équipe commerciale » sur l'accueil) ;
 * - isOverdueNotice : opportunité passée « En retard » (envoyée vers 4 h) :
 *   supprimée d'office, à la demande de Carine.
 *
 * Même détection que src/features/sales-digest/lib/sellsy.js (test de parité).
 */
const SUBJECT_RE = /^\s*\[notification sellsy\]/i;
const OVERDUE_RE = /a pass[ée] l'opportunit[ée] de .+? [àa] en retard/i;

function isSellsyNotification(m) {
  return SUBJECT_RE.test(String((m && m.subject) || "")) || /@sellsy\.com/i.test(String((m && m.from) || ""));
}

function isOverdueNotice(m) {
  return isSellsyNotification(m) && OVERDUE_RE.test(String((m && (m.bodyText || m.snippet)) || ""));
}

/** Résumé d'une ligne sans IA : la phrase « X a créé le devis », etc. */
function sellsySummaryLine(m) {
  const lines = String((m && (m.bodyText || m.snippet)) || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => / a (cr[ée]{2}|pass[ée]|chang[ée]|ajout[ée]|ouvert)\b/.test(l)) || lines[0] || "";
  const subject = String((m && m.subject) || "").replace(SUBJECT_RE, "").trim();
  return `Sellsy : ${line.replace(/\s*:\s*$/, "")}${subject ? ` (${subject})` : ""}`.slice(0, 240);
}

module.exports = {isSellsyNotification, isOverdueNotice, sellsySummaryLine};
