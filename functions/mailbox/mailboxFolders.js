/**
 * mailboxFolders — dossiers de classement de la boîte (relevés à chaque
 * passage du facteur), pour le bouton « Classer » de l'application.
 * Démonstration : quelques dossiers d'exemple.
 */
const {onRequest} = require("firebase-functions/v2/https");
const {db} = require("../lib/firebase-admin");
const {requireRole} = require("../lib/admin-auth");
const {ALLOWED_ORIGINS} = require("../lib/cors");
const {isImapMailbox, isReadOnlyMailbox} = require("../lib/mailbox-provider");

const DEMO = [
  {path: "Clients", label: "Clients", depth: 0},
  {path: "Clients/CSE", label: "Clients › CSE", depth: 1},
  {path: "Fournisseurs", label: "Fournisseurs", depth: 0},
  {path: "08 Vente", label: "08 Vente", depth: 0},
  {path: "08 Vente/eshop", label: "08 Vente › eshop", depth: 1},
];

exports.mailboxFolders = onRequest(
    {region: "europe-west1", cors: ALLOWED_ORIGINS, invoker: "public"},
    async (req, res) => {
      if (req.method !== "POST") return res.status(405).json({error: "Method not allowed"});
      try {
        await requireRole(req);
      } catch (authErr) {
        return res.status(authErr.status || 401).json({error: authErr.message});
      }
      if (!isImapMailbox()) return res.status(200).json({folders: DEMO, readOnly: false});
      const state = (await db.doc("mailbox_state/imap").get()).data() || {};
      return res.status(200).json({folders: state.folder_list || [], readOnly: isReadOnlyMailbox()});
    },
);
