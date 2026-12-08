/**
 * Relève de la vraie boîte IMAP (OVH) — toutes les 5 minutes (2 minutes,
 * 1 Gio : trop coûteux, alerte budget du 03/12), et à la
 * demande (bouton administrateur « Relever la boîte maintenant »).
 * Sans effet tant que MAILBOX_PROVIDER n'est pas « imap ».
 */
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {onRequest} = require("firebase-functions/v2/https");
const {logger} = require("firebase-functions");
const {db, admin} = require("../lib/firebase-admin");
const {requireAdmin} = require("../lib/admin-auth");
const {ALLOWED_ORIGINS} = require("../lib/cors");
const {isImapMailbox, isReadOnlyMailbox, mailboxSecrets, imapConfig} = require("../lib/mailbox-provider");
const {syncImapMailbox, STATE_DOC} = require("../lib/imap-sync");
const {restoreSellsyAlertsOnce} = require("../lib/sellsy-alerts");
const {reanalyzeIfNeeded} = require("../lib/reanalyze");
const {MODEL_VERSION, analyzePending} = require("../analyze/analyzeEmail");

let running = false;

async function runSync(trigger) {
  if (running) return {skipped: "déjà en cours"};
  running = true;
  try {
    const report = await syncImapMailbox({db, admin, cfg: imapConfig(), logger});
    // Consignes d'analyse changées : une seule relance pour les e-mails déjà là.
    // Incident du 07/12 : alertes Sellsy de Carine remises en place (une fois).
    report.alerts = await restoreSellsyAlertsOnce({db, admin, cfg: imapConfig(), logger, readOnly: isReadOnlyMailbox()}).catch((err) => {
      logger.error("syncMailbox: rattrapage des alertes impossible", {error: String(err && err.message).slice(0, 300)});
      return null;
    });
    report.reanalyzed = await reanalyzeIfNeeded({db, admin, version: MODEL_VERSION, logger}).catch(() => 0);
    // Analyse IA des nouveaux e-mails, ici et nulle part ailleurs (incident 04/12).
    report.analysis = await analyzePending({max: 40, deadlineMs: Date.now() + 150000}).catch((err) => {
      logger.error("syncMailbox: analyse impossible", {error: String(err && err.message).slice(0, 300)});
      return null;
    });
    return report;
  } catch (err) {
    // Jamais le mot de passe dans les journaux : seulement le message d'erreur.
    logger.error("syncMailbox: échec", {trigger, error: String(err && err.message).slice(0, 300)});
    await db.doc(STATE_DOC).set({last_error: String(err && err.message).slice(0, 300), last_error_at: admin.firestore.FieldValue.serverTimestamp()}, {merge: true}).catch(() => {});
    throw err;
  } finally {
    running = false;
  }
}

exports.syncMailbox = onSchedule(
    {schedule: "every 5 minutes", region: "europe-west1", secrets: ["ANTHROPIC_API_KEY", ...mailboxSecrets()], timeoutSeconds: 240, memory: "512MiB", maxInstances: 1},
    async () => {
      if (!isImapMailbox()) return;
      await runSync("schedule");
    },
);

exports.syncMailboxNow = onRequest(
    {region: "europe-west1", cors: ALLOWED_ORIGINS, secrets: ["ANTHROPIC_API_KEY", ...mailboxSecrets()], timeoutSeconds: 240, memory: "512MiB", invoker: "public"},
    async (req, res) => {
      if (req.method !== "POST") return res.status(405).json({error: "Method not allowed"});
      try {
        await requireAdmin(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({error: authErr.message});
      }
      if (!isImapMailbox()) return res.status(409).json({error: "La vraie boîte n'est pas encore branchée."});
      try {
        const report = await runSync("manual");
        return res.status(200).json({ok: true, ...report});
      } catch (err) {
        return res.status(502).json({error: `Relève impossible : ${String(err && err.message).slice(0, 200)}`});
      }
    },
);
