/**
 * Quand les consignes d'analyse changent (nouvelle MODEL_VERSION), on relance
 * UNE fois l'analyse des e-mails de la boîte de réception déjà relevés : il
 * suffit de les marquer analysis_pending : la relève les confie à Alice.
 * SWEEP : relance unique supplémentaire (04/12, fin du déclencheur
 * Firestore) pour les e-mails restés sans analyse. Notifications Sellsy et eshop : ignorées (sans IA).
 * Coût : un appel Haiku par e-mail (environ 0,3 $ pour 150 e-mails).
 */
const {isDigestedMail} = require("./sales-notifications");

async function reanalyzeIfNeeded({db, admin, version, logger, max = 300}) {
  const stateRef = db.doc("mailbox_state/analysis");
  const state = (await stateRef.get()).data() || {};
  // 2 (07/12) : relance des e-mails en échec à cause de la clé (espace de travail).
  const SWEEP = 2;
  if (state.version === version && state.sweep === SWEEP) return 0;
  const snap = await db.collection("messages").orderBy("receivedAt", "desc").limit(max).get();
  let n = 0;
  let batch = db.batch();
  for (const d of snap.docs) {
    const m = d.data();
    const labels = Array.isArray(m.labels) ? m.labels : [];
    if (!labels.includes("INBOX") || isDigestedMail(m)) continue;
    if (m.analysis && m.analysis.modelVersion === version && m.analysis.status === "completed") continue;
    if (m.analysis_pending) continue;
    batch.update(d.ref, {"analysis_pending": true, "analysis.attempts": 0});
    n += 1;
    if (n % 200 === 0) {
      await batch.commit();
      batch = db.batch();
    }
  }
  await batch.commit();
  await stateRef.set({version, sweep: SWEEP, at: admin.firestore.FieldValue.serverTimestamp(), count: n}, {merge: true});
  if (logger) logger.info("reanalyzeIfNeeded", {version, count: n});
  return n;
}

module.exports = {reanalyzeIfNeeded};
