/**
 * aiUsage — compteur de dépense IA affiché dans l'application (demande de
 * Mickaël, 03/12) : la dépense sur la clé Anthropic en service depuis sa mise
 * en place, le mois en cours et le plafond.
 *
 * Coûts ESTIMÉS par l'application à partir des jetons consommés et du tarif
 * public de chaque modèle (lib/observability.js) : très proches de la
 * facture Anthropic, qui reste la référence.
 */
const {onRequest} = require("firebase-functions/v2/https");
const {db} = require("../lib/firebase-admin");
const {requireRole} = require("../lib/admin-auth");
const {ALLOWED_ORIGINS} = require("../lib/cors");
const {currentPeriod} = require("../lib/observability");
const {budgetDocPath, resolveBudgetConfig, keyFingerprint, keyDocPath} = require("../lib/budget-guard");

const LABELS = {
  analyzeEmail: "Analyse des e-mails",
  generateReplyDraft: "Brouillons de réponse",
  summarizeThread: "Résumés de discussion",
  summarizeRecentEmails: "Résumé des 12 heures",
  assistantChat: "Questions à Alice",
  supplierOrder: "Commandes fournisseurs",
};

exports.aiUsage = onRequest(
    {region: "europe-west1", cors: ALLOWED_ORIGINS, secrets: ["ANTHROPIC_API_KEY"], invoker: "public"},
    async (req, res) => {
      if (req.method !== "POST") return res.status(405).json({error: "Method not allowed"});
      try {
        await requireRole(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({error: authErr.message});
      }
      const period = currentPeriod(Date.now());
      const fp = keyFingerprint();
      const [month, key] = await Promise.all([
        db.doc(budgetDocPath(period)).get(),
        fp ? db.doc(keyDocPath(fp)).get() : Promise.resolve(null),
      ]);
      const m = month.exists ? month.data() : {};
      const k = key && key.exists ? key.data() : {};
      const cfg = resolveBudgetConfig();
      const byFn = Object.entries(m.usage_by_fn || {})
          .map(([fn, v]) => ({label: LABELS[fn] || fn, calls: Number(v.calls) || 0, costUsd: Number(v.cost_usd) || 0}))
          .sort((a, b) => b.costUsd - a.costUsd);
      return res.status(200).json({
        period,
        month: {costUsd: Number(m.usage_cost_usd) || 0, calls: Number(m.usage_calls) || 0},
        capUsd: cfg.enabled ? cfg.capUsd : null,
        key: {
          costUsd: Number(k.cost_usd) || 0,
          calls: Number(k.calls) || 0,
          sinceMs: k.since && k.since.toMillis ? k.since.toMillis() : null,
          // Les 4 derniers caractères seulement, pour reconnaître la clé.
          last4: String(process.env.ANTHROPIC_API_KEY || "").trim().slice(-4) || null,
        },
        byFn,
      });
    },
);
