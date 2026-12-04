/**
 * analyzeEmail — analyse IA générique de chaque e-mail entrant.
 *
 * Déclencheur, idempotence, verrou « processing », limitation de la
 * concurrence et écriture du statut d'échec : repris de la fonction Trendl
 * du même nom (Sprint 12 → 95).
 *
 * Changé : une seule étape générique (lib/prompts-generic.js) produisant
 * catégorie (action / info / newsletter / spam / personal), nom et entreprise
 * de l'expéditeur (seulement si présents dans l'e-mail), résumé en une phrase
 * et action attendue. Retirés : classification « commercial » propre à une
 * agence d'influence, extraction de marques/créateurs/agences/montants et
 * rapprochement avec le CRM (crm-matcher), qualification d'opportunités.
 *
 * Ne consomme pas d'IA pour : messages sortants, messages déjà en spam
 * (Gmail ou domaine bloqué), brouillons, e-mails de commande de l'eshop,
 * notifications Sellsy (résumé sans
 * IA ; celles « En retard » sont mises à la corbeille d'office, demande de
 * Carine — en boîte simulée ; boîte réelle : marquées auto_discard, la
 * corbeille passera par le connecteur OVH).
 */
const {onDocumentWritten} = require("firebase-functions/v2/firestore");
const {logger} = require("firebase-functions");
const {db, admin} = require("../lib/firebase-admin");
const {getAnthropicClient, MODEL_HAIKU} = require("../lib/anthropic-client");
const {generateStructured} = require("../lib/ai-provider");
const {emailAnalysisOutputSchema} = require("../lib/validation/ai-schemas");
const {messageDirection, isDraftMessage} = require("../lib/message-direction");
const {buildAnalyzeSystem, TOOL_ANALYZE, buildAnalyzeUser} = require("../lib/prompts-generic");
const {loadAiProfile} = require("../lib/ai-profile");
const {readAssistantSettings, effectiveProfile, autoDeleteRuleFor} = require("../lib/assistant-settings");
const {isSellsyNotification, isOverdueNotice, sellsySummaryLine, isEshopMail, eshopSummaryLine} = require("../lib/sales-notifications");
const {isSimulatedMailbox, simulateLabels} = require("../lib/simulated-mailbox");
const {isImapMailbox, isReadOnlyMailbox, imapConfig, mailboxSecrets} = require("../lib/mailbox-provider");
const {imapApplyAction} = require("../lib/imap-mailbox");

// v2 : contexte et priorités du client (questionnaire v2), champ « urgent ».
// v3 (MJC 03/12) : forOwner, action attendue de la titulaire seulement.
const MODEL_VERSION = "khentik-generic-v3";
const MAX_ATTEMPTS = 3;
// Garde-fou (incident 03/12) : au-delà, plus aucune analyse IA ce jour-là.
// Usage normal de MJC : ~100 e-mails par jour. Réglable : ANALYSIS_MAX_PER_DAY.
const MAX_PER_DAY = Math.max(1, Number(process.env.ANALYSIS_MAX_PER_DAY || 400));

/** Compte une analyse du jour ; false si le plafond quotidien est atteint. */
async function takeDailySlot() {
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.doc(`system/analysis-day-${day}`);
  return db.runTransaction(async (tx) => {
    const n = Number(((await tx.get(ref)).data() || {}).count || 0);
    if (n >= MAX_PER_DAY) return false;
    tx.set(ref, {day, count: n + 1, cap: MAX_PER_DAY}, {merge: true});
    return true;
  });
}
// Erreurs qui ne passeront pas en réessayant (plafond atteint, crédit épuisé, clé refusée).
const FINAL_ERROR = /budget|plafond|credit|crédit|billing|401|403|invalid.*key|authentication/i;

/**
 * Met un e-mail à la corbeille : vraiment dans la boîte OVH (hors lecture
 * seule), sinon dans l'application seulement. Complète `patch`.
 */
async function moveToTrash(m, patch, messageId) {
  if (isSimulatedMailbox()) {
    patch.labels = simulateLabels(m.labels || [], "trash");
  } else if (isImapMailbox() && !isReadOnlyMailbox() && m.imap) {
    try {
      const r = await imapApplyAction(imapConfig(), m, "trash");
      patch.labels = r.labels;
      patch.imap = r.imap;
    } catch (err) {
      logger.warn("analyzeEmail: corbeille OVH impossible", {messageId, error: err.message});
    }
  }
}

/** Faut-il analyser ce message ? Pur (exporté pour les tests). */
function analysisDecision(m) {
  if (!m) return "skip:deleted";
  const labels = Array.isArray(m.labels) ? m.labels : [];
  if (isDraftMessage(labels)) return "skip:draft";
  if (messageDirection(labels) === "outbound") return "skip:outbound";
  if (m.analysis && m.analysis.modelVersion === MODEL_VERSION &&
    ["completed", "processing", "quota"].includes(m.analysis.status)) return "skip:done";
  // INCIDENT 03/12 : un échec réécrivait le document, ce qui redéclenchait
  // l'analyse, qui échouait encore… boucle sans fin (écritures Firestore et
  // messages Pub/Sub facturés). Désormais : 3 essais au plus par version.
  if (m.analysis && m.analysis.modelVersion === MODEL_VERSION && m.analysis.status === "failed" &&
    Number(m.analysis.attempts || 1) >= MAX_ATTEMPTS) return "skip:failed";
  if (m.spam_filtered || labels.includes("SPAM")) return "spam";
  if (isOverdueNotice(m)) return labels.includes("TRASH") || m.auto_discard ? "skip:discarded" : "discard";
  if (isSellsyNotification(m)) return "sales";
  if (isEshopMail(m)) return "digest";
  return "analyze";
}

exports.analyzeEmail = onDocumentWritten(
    {document: "messages/{messageId}", region: "europe-west1", secrets: ["ANTHROPIC_API_KEY", ...mailboxSecrets()], timeoutSeconds: 120, maxInstances: 8},
    async (event) => {
      const messageId = event.params.messageId;
      const after = event.data && event.data.after;
      const m = after && after.exists ? after.data() : null;
      const decision = analysisDecision(m);
      if (decision.startsWith("skip")) return;
      const ref = db.collection("messages").doc(messageId);

      // Suppression sans sommation (règles de Carine, Réglages → Priorités) :
      // à la corbeille, sans analyse IA.
      const labelsNow = Array.isArray(m.labels) ? m.labels : [];
      if (decision !== "spam" && labelsNow.includes("INBOX")) {
        const settings = await readAssistantSettings().catch(() => ({}));
        const rule = autoDeleteRuleFor(m, (settings.priorities && settings.priorities.autoDelete) || []);
        if (rule) {
          const patch = {
            auto_discard: true,
            auto_delete_rule: rule,
            analysis: {
              status: "completed", modelVersion: MODEL_VERSION, category: "info",
              summary1Line: `Supprimé automatiquement (règle : ${rule.field === "subject" ? "objet" : "expéditeur"} contient « ${rule.match} »).`,
              expectedAction: null, senderName: null, senderCompany: null, forOwner: false,
              completedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
          };
          await moveToTrash(m, patch, messageId);
          await ref.set(patch, {merge: true});
          return;
        }
      }
      if (decision === "discard" || decision === "sales" || decision === "digest") {
        const eshop = decision === "digest";
        const analysis = {
          status: "completed", modelVersion: MODEL_VERSION, category: "info",
          summary1Line: eshop ? eshopSummaryLine(m) : sellsySummaryLine(m), expectedAction: null,
          senderName: eshop ? "Eshop" : "Sellsy", senderCompany: null,
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        const patch = {analysis};
        if (decision === "discard") {
          patch.auto_discard = true;
          await moveToTrash(m, patch, messageId);
        }
        await ref.set(patch, {merge: true});
        return;
      }
      if (decision === "spam") {
        await ref.set({analysis: {
          status: "completed", modelVersion: MODEL_VERSION, category: "spam",
          summary1Line: "Message classé en spam.", expectedAction: null, senderName: null, senderCompany: null,
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        }}, {merge: true});
        return;
      }
      try {
        if (!(await takeDailySlot())) {
          logger.error("analyzeEmail: plafond quotidien atteint, analyse suspendue", {messageId, cap: MAX_PER_DAY, alert: "analysis_daily_cap"});
          await ref.set({analysis: {status: "quota", modelVersion: MODEL_VERSION, summary1Line: m.snippet || m.subject || "",
            error: `Plafond de ${MAX_PER_DAY} analyses par jour atteint.`}}, {merge: true});
          return;
        }
        await ref.set({analysis: {status: "processing", modelVersion: MODEL_VERSION, startedAt: admin.firestore.FieldValue.serverTimestamp()}}, {merge: true});
        const client = await getAnthropicClient();
        const out = await generateStructured(client, {
          model: MODEL_HAIKU,
          system: buildAnalyzeSystem(effectiveProfile(loadAiProfile(), await readAssistantSettings().catch(() => ({})))),
          user: buildAnalyzeUser(m),
          tool: TOOL_ANALYZE,
          schema: emailAnalysisOutputSchema,
          maxTokens: 600,
          label: "analyzeEmail",
        });
        await ref.set({analysis: {
          ...out,
          status: "completed",
          modelVersion: MODEL_VERSION,
          model: MODEL_HAIKU,
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        }}, {merge: true});
      } catch (err) {
        logger.error("analyzeEmail: échec", {messageId, error: err.message});
        const final = FINAL_ERROR.test(`${err.code || ""} ${err.status || ""} ${err.message || ""}`);
        const previous = m.analysis && m.analysis.modelVersion === MODEL_VERSION ? Number(m.analysis.attempts || 0) : 0;
        await ref.set({analysis: {
          status: "failed",
          modelVersion: MODEL_VERSION,
          attempts: final ? MAX_ATTEMPTS : previous + 1,
          error: String(err.message || "").slice(0, 300),
        }}, {merge: true}).catch(() => {});
      }
    },
);

exports.analysisDecision = analysisDecision;
exports.MAX_ATTEMPTS = MAX_ATTEMPTS;
exports.MODEL_VERSION = MODEL_VERSION;
