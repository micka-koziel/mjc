/**
 * « Guichet d'envoi » de sendReplyDraft, quelle que soit la prise :
 *   - gmail : API Gmail (connecteur hérité de Trendl) ;
 *   - imap  : SMTP OVH + double dans « Envoyés », et l'e-mail envoyé est
 *             aussitôt rangé dans le fil côté application.
 * Même interface pour les deux : sender(), threadingHeaders(head), send(p), draft(p).
 */
const crypto = require("crypto");
const {createGmailClientAuto, sendMessage, createDraft, buildRawEmail} = require("./gmail-client");
const {resolveSender, formatFrom} = require("./sender-identity");
const {fetchThreadingHeaders, threadingFrom} = require("./reply-quote");
const {imapConfig} = require("./mailbox-provider");
const {smtpSendRaw, imapSaveDraft, docIdFor} = require("./imap-mailbox");

const EMAIL_RE = /[^\s<>,;"']+@[^\s<>,;"']+\.[^\s<>,;"']+/g;
const emailsIn = (...fields) => fields.flatMap((f) => String(f || "").match(EMAIL_RE) || []);
const splitList = (v) => String(v || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
const fromBase64Url = (b) => Buffer.from(String(b).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

async function gmailTransport({adminUid, logger}) {
  const gmail = await createGmailClientAuto();
  return {
    kind: "gmail",
    async sender() {
      const profile = await gmail.users.getProfile({userId: "me"});
      return resolveSender(gmail, adminUid, profile.data.emailAddress, logger);
    },
    threadingHeaders: (head) => fetchThreadingHeaders(gmail, head && head.gmailId),
    send: (p) => sendMessage(gmail, p),
    draft: (p) => createDraft(gmail, p),
  };
}

function imapTransport({db, admin, cfg = imapConfig()}) {
  const from = cfg.fromName ? formatFrom(cfg.fromName, cfg.address) : cfg.address;
  return {
    kind: "imap",
    async sender() {
      return {from, email: cfg.address, alias: false, name: "", signature: ""};
    },
    async threadingHeaders(head) {
      return head ? threadingFrom(head.message_id_header, head.references_header) : {};
    },
    async send(p) {
      const messageId = `<mjc-${crypto.randomUUID()}@${(cfg.address.split("@")[1] || "mjc.local")}>`;
      const date = new Date();
      const raw = fromBase64Url(buildRawEmail({...p, messageId, date: date.toUTCString()}));
      const recipients = emailsIn(p.to, p.cc, p.bcc);
      await smtpSendRaw(cfg, raw, {from: cfg.address, recipients});
      // L'envoi est parti : on le range tout de suite dans le fil (la relève
      // de « Envoyés » le reconnaîtra au même identifiant, sans doublon).
      const id = docIdFor(messageId);
      await db.collection("messages").doc(id).set({
        gmailId: id,
        threadId: p.threadId || `t-${id}`,
        from: p.from,
        to: splitList(p.to),
        cc: splitList(p.cc),
        subject: p.subject || "",
        snippet: String(p.bodyText || "").replace(/\s+/g, " ").trim().slice(0, 160),
        bodyText: String(p.bodyText || ""),
        bodyHtml: p.bodyHtml || "",
        labels: ["SENT"],
        direction: "outbound",
        attachments: (p.attachments || []).map((a) => ({filename: a.filename, mimeType: a.mimeType || "", sizeBytes: a.sizeBytes || 0})),
        has_list_unsubscribe: false,
        app_notification: false,
        message_id_header: messageId,
        references_header: p.references ? `${p.references}` : null,
        receivedAt: admin.firestore.Timestamp.fromDate(date),
        ingestedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      return {id, threadId: p.threadId || null, messageId};
    },
    async draft(p) {
      const raw = fromBase64Url(buildRawEmail({...p, date: new Date().toUTCString()}));
      await imapSaveDraft(cfg, raw);
      return {id: null, threadId: p.threadId || null};
    },
  };
}

async function createMailTransport({provider, adminUid, logger, db, admin}) {
  return provider === "imap" ? imapTransport({db, admin}) : gmailTransport({adminUid, logger});
}

module.exports = {createMailTransport, imapTransport, emailsIn};
