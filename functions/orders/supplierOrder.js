/**
 * supplierOrder — « Passer une commande fournisseur ».
 *
 * Body : {action: "draft", supplier: {name, email}, request}
 *        → {subject, body, alert, examples: n}  (rédaction IA, rien n'est envoyé ;
 *          alert = remarque pour la dirigeante, hors e-mail, ex. seuil de remise)
 *        {action: "send", supplier, subject, body}
 *        → {ok, simulated}  (boîte simulée : rangé dans « Envoyés ») ;
 *        boîte OVH (IMAP) : vrai envoi SMTP + double dans « Envoyés »
 *        (refusé en lecture seule) ; Gmail : 501, l'écran propose « Ouvrir
 *        dans ma messagerie ».
 */
const {onRequest} = require("firebase-functions/v2/https");
const {logger} = require("firebase-functions");
const {db, admin} = require("../lib/firebase-admin");
const {requireRole} = require("../lib/admin-auth");
const {ALLOWED_ORIGINS} = require("../lib/cors");
const {getAnthropicClient, MODEL_HAIKU} = require("../lib/anthropic-client");
const {generateStructured} = require("../lib/ai-provider");
const {aiErrorResponse} = require("../lib/text-safe");
const {isSimulatedMailbox, buildSentMessage, loadDemoDataset} = require("../lib/simulated-mailbox");
const {requestSchema, draftSchema, TOOL_ORDER, SYSTEM_ORDER, pickExamples, buildOrderUser} = require("../lib/supplier-order");
const {mailboxProvider, mailboxSecrets, isReadOnlyMailbox, READ_ONLY_ERROR} = require("../lib/mailbox-provider");
const {imapTransport} = require("../lib/mail-transport");
const {withSimpleHtmlBody} = require("../lib/email-html");

exports.supplierOrder = onRequest(
    {region: "europe-west1", cors: ALLOWED_ORIGINS, secrets: ["ANTHROPIC_API_KEY", ...mailboxSecrets()], timeoutSeconds: 60, invoker: "public"},
    async (req, res) => {
      if (req.method !== "POST") return res.status(405).json({error: "Method not allowed"});
      let principal;
      try {
        principal = await requireRole(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({error: authErr.message});
      }
      const parsed = requestSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(422).json({error: "Demande invalide : fournisseur ou texte manquant."});
      const {action, supplier, request, subject, body} = parsed.data;

      if (action === "send") {
        if (!subject || !body) return res.status(422).json({error: "Objet et texte de l'e-mail requis."});
        if (mailboxProvider() === "imap") {
          if (isReadOnlyMailbox()) return res.status(423).json({error: READ_ONLY_ERROR, code: "read_only"});
          const transport = imapTransport({db, admin});
          const sender = await transport.sender();
          const sent = await transport.send(withSimpleHtmlBody({
            from: sender.from,
            to: [supplier.email, ...supplier.to].join(", "),
            cc: supplier.cc.length ? supplier.cc.join(", ") : undefined,
            subject,
            bodyText: body,
          }));
          logger.info("supplierOrder: commande envoyée", {by: principal.uid, id: sent.id});
          return res.status(200).json({ok: true, simulated: false, threadId: sent.threadId});
        }
        if (!isSimulatedMailbox()) {
          return res.status(501).json({error: "Envoi direct indisponible sur cette boîte. Utilisez « Ouvrir dans ma messagerie »."});
        }
        const now = Date.now();
        const threadId = `order-${now}`;
        const {receivedAtMs, ...doc} = buildSentMessage({
          original: {threadId, from: supplier.email}, text: body, subject, recipients: [supplier.email, ...supplier.to], cc: supplier.cc,
          mode: "send", mailboxAddress: (loadDemoDataset() || {}).mailboxAddress, now,
        });
        const ref = db.collection("messages").doc(threadId);
        await ref.set({...doc, gmailId: threadId, receivedAt: admin.firestore.Timestamp.fromMillis(receivedAtMs), ingestedAt: admin.firestore.FieldValue.serverTimestamp()});
        logger.info("supplierOrder: commande envoyée (simulée)", {by: principal.uid, threadId});
        return res.status(200).json({ok: true, simulated: true, threadId});
      }

      try {
        const snap = await db.collection("messages").orderBy("receivedAt", "desc").limit(400).get();
        const examples = pickExamples(snap.docs.map((d) => d.data()), [supplier.email, ...supplier.to]);
        const client = await getAnthropicClient();
        const out = await generateStructured(client, {
          model: MODEL_HAIKU,
          system: SYSTEM_ORDER,
          user: buildOrderUser({supplier, request, examples}),
          tool: TOOL_ORDER,
          schema: draftSchema,
          maxTokens: 800,
          label: "supplierOrder",
        });
        return res.status(200).json({subject: out.subject, body: out.body, alert: out.alerte || null, examples: examples.length});
      } catch (err) {
        logger.error("supplierOrder: échec", {error: err.message});
        const pub = aiErrorResponse(err);
        return res.status(pub.status).json(pub.body);
      }
    },
);
