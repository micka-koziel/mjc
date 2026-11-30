/**
 * Notifications Sellsy de l'équipe commerciale, côté fonctions.
 *
 * - isSellsyNotification : exclues de l'analyse IA (structurées, inutile de
 *   payer une analyse) et du résumé des 12 dernières heures (elles ont leur
 *   propre résumé « Équipe commerciale » sur l'accueil) ;
 * - isOverdueNotice : opportunité passée « En retard » (envoyée vers 4 h) :
 *   supprimée d'office, à la demande de Carine.
 *
 * Commandes de l'eshop (Odoo, 4 e-mails par commande) : mêmes règles —
 * sans IA, hors résumé 12 h ; résumées sur l'accueil (« Commandes eshop »).
 *
 * Même détection que src/features/sales-digest/lib/sellsy.js et eshop.js
 * (tests de parité).
 */
const SUBJECT_RE = /^\s*\[notification sellsy\]/i;
const OVERDUE_RE = /a pass[ée] l'opportunit[ée] de .+? [àa] en retard/i;

function isSellsyNotification(m) {
  return SUBJECT_RE.test(String((m && m.subject) || "")) || /@sellsy\.com/i.test(String((m && m.from) || ""));
}

function isOverdueNotice(m) {
  return isSellsyNotification(m) && OVERDUE_RE.test(String((m && (m.bodyText || m.snippet)) || ""));
}

const ESHOP_LABEL = "08 Vente/eshop";
const ORDER_RE = /commande \(ref (S\d{3,})\)/i;
const TECH_RE = /(facture \(r[ée]f inv\/|vous avez [ée]t[ée] assign[ée] [àa] (facture brouillon \()?S\d{3,})/i;

function isEshopOrder(m) {
  return ORDER_RE.test(String((m && m.subject) || ""));
}

function isEshopMail(m) {
  return isEshopOrder(m) || TECH_RE.test(String((m && m.subject) || ""));
}

/** Mail résumé à part sur l'accueil (Sellsy ou eshop) : ni IA, ni résumé 12 h, ni « À traiter ». */
function isDigestedMail(m) {
  return isSellsyNotification(m) || isEshopMail(m);
}

function eshopSummaryLine(m) {
  const subject = String((m && m.subject) || "");
  const ref = (/S\d{3,}/.exec(subject) || [])[0] || "";
  return isEshopOrder(m) ? `Eshop : nouvelle commande ${ref}` : `Eshop : e-mail technique (${subject.slice(0, 80)})`;
}

/** Résumé d'une ligne sans IA : la phrase « X a créé le devis », etc. */
function sellsySummaryLine(m) {
  const lines = String((m && (m.bodyText || m.snippet)) || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => / a (cr[ée]{2}|pass[ée]|chang[ée]|ajout[ée]|ouvert)\b/.test(l)) || lines[0] || "";
  const subject = String((m && m.subject) || "").replace(SUBJECT_RE, "").trim();
  return `Sellsy : ${line.replace(/\s*:\s*$/, "")}${subject ? ` (${subject})` : ""}`.slice(0, 240);
}

module.exports = {isSellsyNotification, isOverdueNotice, sellsySummaryLine, isEshopMail, isEshopOrder, isDigestedMail, eshopSummaryLine, ESHOP_LABEL};
