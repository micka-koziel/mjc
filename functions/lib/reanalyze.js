/**
 * Quand les consignes d'analyse changent (nouvelle MODEL_VERSION), on relance
 * UNE fois l'analyse des e-mails de la boîte de réception déjà relevés : il
 * suffit de les « toucher », analyzeEmail se redéclenche et voit l'ancienne
 * version. Notifications Sellsy et eshop : ignorées (sans IA).
 * Coût : un appel Haiku par e-mail (environ 0,3 $ pour 150 e-mails).
 */
const {isDigestedMail} = require("./sales-notifications");

async function reanalyzeIfNeeded({db, admin, version, logger, max = 300}) {
  const stateRef = db.doc("mailbox_state/analysis");
  const state = (await stateRef.get()).data() || {};
  if (state.version === version) return 0;
  const snap = await db.collection("messages").orderBy("receivedAt", "desc").limit(max).get();
  let n = 0;
  let batch = db.batch();
  for (const d of snap.docs) {
    const m = d.data();
    const labels = Array.isArray(m.labels) ? m.labels : [];
    if (!labels.includes("INBOX") || isDigestedMail(m)) continue;
    if (m.analysis && m.analysis.modelVersion === version) continue;
    batch.update(d.ref, {reanalyze_at: admin.firestore.FieldValue.serverTimestamp()});
    n += 1;
    if (n % 200 === 0) {
      await batch.commit();
      batch = db.batch();
    }
  }
  await batch.commit();
  await stateRef.set({version, at: admin.firestore.FieldValue.serverTimestamp(), count: n}, {merge: true});
  if (logger) logger.info("reanalyzeIfNeeded", {version, count: n});
  return n;
}

module.exports = {reanalyzeIfNeeded};
