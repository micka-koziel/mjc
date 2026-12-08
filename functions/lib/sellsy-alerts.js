/**
 * Rattrapage unique de l'incident du 07/12 : les « Nouvelle alerte Sellsy »
 * (pense-bêtes de Carine) avaient été supprimées avec les notifications
 * d'équipe. Une seule fois : on remet en boîte de réception celles qui sont
 * à la corbeille, et on fait relire toutes les alertes (elles vont désormais
 * dans « À traiter »). Ne touche à aucun autre e-mail.
 */
const {isSellsyAlert} = require("./sales-notifications");
const {imapApplyAction} = require("./imap-mailbox");

const FLAG = "sellsy_alerts_restored_v1";

async function restoreSellsyAlertsOnce({db, admin, cfg, logger, readOnly = false, max = 400, applyAction = imapApplyAction}) {
  const stateRef = db.doc("mailbox_state/imap");
  const state = (await stateRef.get()).data() || {};
  if (state[FLAG] || readOnly) return null;
  const snap = await db.collection("messages").orderBy("receivedAt", "desc").limit(max).get();
  const report = {restored: 0, relabelled: 0, failed: 0};
  for (const d of snap.docs) {
    const m = d.data();
    if (!isSellsyAlert(m)) continue;
    const labels = Array.isArray(m.labels) ? m.labels : [];
    const patch = {analysis_pending: true, analysis: admin.firestore.FieldValue.delete()};
    if (labels.includes("TRASH") && m.imap) {
      try {
        const r = await applyAction(cfg, m, "move", {folder: "INBOX"});
        patch.imap = r.imap;
        patch.labels = ["INBOX", "UNREAD"];
        report.restored += 1;
      } catch (err) {
        report.failed += 1;
        if (logger) logger.warn("restoreSellsyAlerts: retour impossible", {messageId: d.id, error: err.message});
        continue;
      }
    }
    await d.ref.set(patch, {merge: true});
    report.relabelled += 1;
  }
  await stateRef.set({[FLAG]: true, [`${FLAG}_report`]: report}, {merge: true});
  if (logger) logger.info("restoreSellsyAlerts", report);
  return report;
}

module.exports = {restoreSellsyAlertsOnce, FLAG};
