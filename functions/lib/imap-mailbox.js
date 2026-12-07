/**
 * Connecteur IMAP/SMTP (boîte OVH de Carine) — la « prise » qui remplace la
 * boîte simulée quand MAILBOX_PROVIDER=imap.
 *
 * Analogie : un facteur passe relever la boîte toutes les 2 minutes
 * (syncImapMailbox), recopie chaque lettre dans Firestore au même format que
 * le connecteur Gmail (le reste de l'application ne voit pas la différence),
 * et sait aussi ranger ou jeter une lettre dans les dossiers OVH, ou en poster
 * une (SMTP) en gardant un double dans « Envoyés ».
 *
 * Les fonctions PURES (identifiants, fil, libellés, dossiers, document) sont
 * testées ; les fonctions réseau sont minces.
 */
const crypto = require("crypto");
const {simulateLabels} = require("./simulated-mailbox");
const {messageDirection} = require("./message-direction");

const MAX_BODY_TEXT = 100 * 1024;
const MAX_BODY_HTML = 300 * 1024;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const ESHOP_PATH = ["08 Vente", "eshop"];
const ESHOP_LABEL = "08 Vente/eshop";

const sha = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
const cleanId = (s) => String(s || "").trim().replace(/[\r\n\s]+/g, "");

/** Identifiant Firestore stable d'un e-mail : même e-mail = même document (pas de doublon). */
function docIdFor(messageId, fallback) {
  const id = cleanId(messageId);
  return `imap-${sha(id || fallback).slice(0, 24)}`;
}

/** Fil de discussion : la racine de References, sinon In-Reply-To, sinon le Message-ID. */
function threadIdFor({messageId, inReplyTo, references} = {}, fallback) {
  const refs = (Array.isArray(references) ? references : String(references || "").split(/\s+/)).map(cleanId).filter(Boolean);
  const root = refs[0] || cleanId(inReplyTo) || cleanId(messageId) || fallback;
  return `t-${sha(root).slice(0, 20)}`;
}

/** Libellés façon Gmail selon le dossier IMAP et les drapeaux. */
function labelsFor(role, flags = [], folder = "") {
  const set = new Set(flags);
  // Sous-dossier de la titulaire (consulté depuis la Mailbox, 07/12).
  if (role === "folder") return [`folder:${folder}`];
  if (role === "sent") return ["SENT"];
  if (role === "junk") return ["SPAM"];
  if (role === "trash") return ["TRASH"];
  if (role === "eshop") return [ESHOP_LABEL];
  const labels = ["INBOX"];
  if (!set.has("\\Seen")) labels.push("UNREAD");
  return labels;
}

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const NAMES = {
  sent: ["sent", "sent items", "sent messages", "envoyes", "elements envoyes", "messages envoyes"],
  trash: ["trash", "deleted items", "deleted messages", "corbeille", "elements supprimes"],
  junk: ["junk", "spam", "junk e-mail", "courrier indesirable", "indesirables"],
  archive: ["archive", "archives"],
  drafts: ["drafts", "brouillons"],
};
const USE = {sent: "\\Sent", trash: "\\Trash", junk: "\\Junk", archive: "\\Archive", drafts: "\\Drafts"};

/** Segments d'un dossier, sans le préfixe « INBOX » éventuel (OVH range parfois tout sous INBOX). */
function segments(box, delimiter) {
  const parts = String(box.path).split(box.delimiter || delimiter || "/").filter(Boolean);
  return parts.length > 1 && norm(parts[0]) === "inbox" ? parts.slice(1) : parts;
}

/**
 * Repère les dossiers utiles dans la liste IMAP (drapeau « special-use »,
 * sinon nom usuel FR/EN). PUR.
 * @return {{inbox: string, sent?: string, trash?: string, junk?: string, archive?: string, drafts?: string, eshop?: string}}
 */
function resolveFolders(list = [], delimiter = "/") {
  const out = {inbox: "INBOX"};
  for (const role of Object.keys(USE)) {
    const byUse = list.find((b) => b.specialUse === USE[role] || (b.flags && [...b.flags].includes(USE[role])));
    const byName = list.find((b) => {
      const seg = segments(b, delimiter);
      return seg.length === 1 && NAMES[role].includes(norm(seg[0]));
    });
    const hit = byUse || byName;
    if (hit) out[role] = hit.path;
  }
  // « 08 Vente/eshop », « Vente/eShop »… : dernier niveau « eshop » sous un dossier « vente ».
  const eshops = list.filter((b) => {
    const seg = segments(b, delimiter).map(norm);
    return seg.length >= 1 && seg[seg.length - 1] === "eshop";
  });
  const underVente = eshops.filter((b) => {
    const seg = segments(b, delimiter).map(norm);
    return seg.length >= 2 && seg[seg.length - 2].includes("vente");
  });
  // Ancien dossier créé par l'application (« 08 Vente/eshop ») : en dernier recours.
  const appMade = (b) => segments(b, delimiter).map(norm).join("/") === "08 vente/eshop";
  const eshop = underVente.find((b) => !appMade(b)) || underVente[0] || eshops[0];
  if (eshop) out.eshop = eshop.path;
  return out;
}

const addr = (a) => (a && a.address ? (a.name ? `${a.name} <${a.address}>` : a.address) : "");
const addrList = (field) => ((field && field.value) || []).map(addr).filter(Boolean);

/**
 * E-mail analysé (mailparser) → document Firestore, au format du connecteur
 * Gmail. PUR.
 */
function toMessageDoc(parsed, {role, flags = [], uid, folder, uidValidity, internalDate}) {
  const messageId = cleanId(parsed.messageId);
  const fallback = `${folder}:${uidValidity}:${uid}`;
  const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
  const labels = labelsFor(role, flags, folder);
  const from = addr(parsed.from && parsed.from.value && parsed.from.value[0]) || "";
  const html = typeof parsed.html === "string" ? parsed.html.slice(0, MAX_BODY_HTML) : "";
  const text = readableText(parsed.text, parsed.html).slice(0, MAX_BODY_TEXT);
  const date = parsed.date instanceof Date && !Number.isNaN(parsed.date.getTime()) ? parsed.date : internalDate || new Date();
  const replyTo = addrList(parsed.replyTo)[0] || "";
  return {
    id: docIdFor(messageId, fallback),
    doc: {
      gmailId: docIdFor(messageId, fallback),
      threadId: threadIdFor({messageId, inReplyTo: parsed.inReplyTo, references}, messageId || fallback),
      from,
      to: addrList(parsed.to),
      cc: addrList(parsed.cc),
      subject: parsed.subject || "",
      snippet: text.replace(/\s+/g, " ").trim().slice(0, 160),
      bodyText: text,
      bodyHtml: html,
      labels,
      direction: messageDirection(labels),
      attachments: (parsed.attachments || [])
          .filter((a) => a && a.contentDisposition !== "inline")
          .map((a) => ({filename: a.filename || "pièce jointe", mimeType: a.contentType || "", sizeBytes: Number(a.size || 0)})),
      // mailparser range les en-têtes List-* sous « list » (ex. list.unsubscribe).
      has_list_unsubscribe: Boolean(parsed.headers && parsed.headers.get &&
        (parsed.headers.has("list-unsubscribe") || (parsed.headers.get("list") && parsed.headers.get("list").unsubscribe))),
      app_notification: Boolean(parsed.headers && parsed.headers.has && parsed.headers.has("x-app-notification")),
      reply_to: replyTo || from,
      receivedAtMs: date.getTime(),
      message_id_header: messageId ? `<${messageId.replace(/^<|>$/g, "")}>` : null,
      references_header: references.map((r) => `<${cleanId(r).replace(/^<|>$/g, "")}>`).join(" ") || null,
      imap: {folder, uid, uidValidity: String(uidValidity)},
    },
  };
}

/**
 * Texte lisible d'un e-mail. Les e-mails « tout HTML » (Sellsy, notifications)
 * donnent avec mailparser un texte où les cases du tableau sont collées
 * (« ContactLaura Passa a créé… ») : on reconvertit alors le HTML en gardant
 * un retour à la ligne entre les blocs (cellules, paragraphes). PUR.
 */
function readableText(text, html) {
  const t = String(text || "");
  if (typeof html !== "string" || !html || t.split("\n").filter((l) => l.trim()).length >= 4) return t;
  // eslint-disable-next-line global-require
  const {convert} = require("html-to-text");
  return convert(html, {
    wordwrap: false,
    selectors: [
      {selector: "td", format: "block"},
      {selector: "th", format: "block"},
      {selector: "a", options: {ignoreHref: true}},
      {selector: "img", format: "skip"},
    ],
  }).replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Dossiers de classement de la titulaire (pour « Classer »), du plus haut au
 * plus profond, sans les dossiers système. PUR.
 * @return {{path: string, label: string, depth: number}[]}
 */
function classifyFolders(list = [], delimiter = "/") {
  const system = new Set(Object.values(resolveFolders(list, delimiter)).filter(Boolean));
  system.delete(resolveFolders(list, delimiter).eshop);
  return list
      .filter((b) => b.path && norm(b.path) !== "inbox" && !system.has(b.path) && !(b.flags && [...b.flags].includes("\\Noselect")))
      .map((b) => ({path: b.path, segs: segments(b, delimiter)}))
      .filter((f) => f.segs.length)
      .sort((a, b) => a.segs.join("\u0000").localeCompare(b.segs.join("\u0000"), "fr", {sensitivity: "base"}))
      .map((f) => ({path: f.path, label: f.segs.join(" › "), depth: f.segs.length - 1}));
}

/** Dossier de destination d'une action. */
function targetFolder(action, folders) {
  if (action === "trash") return folders.trash;
  if (action === "spam") return folders.junk;
  if (action === "archive") return folders.archive;
  if (action === "file_eshop") return folders.eshop;
  return null;
}

/* ------------------------------------------------------------------ réseau */

function createImapClient(cfg) {
  // eslint-disable-next-line global-require
  const {ImapFlow} = require("imapflow");
  return new ImapFlow({
    host: cfg.imap.host,
    port: cfg.imap.port,
    secure: cfg.imap.port === 993,
    auth: {user: cfg.user, pass: cfg.password},
    logger: false,
    socketTimeout: 60000,
  });
}

async function withImap(cfg, fn) {
  if (!cfg.imap.host || !cfg.user || !cfg.password) throw new Error("Boîte IMAP non configurée (serveur, identifiant ou mot de passe manquant).");
  const client = createImapClient(cfg);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => {});
  }
}

async function listFolders(client) {
  const list = await client.list();
  const delimiter = (list[0] && list[0].delimiter) || "/";
  return {folders: resolveFolders(list, delimiter), delimiter, list};
}

/** Crée au besoin « Archives » ou « 08 Vente/eshop ». */
async function ensureFolder(client, info, role) {
  if (info.folders[role]) return info.folders[role];
  const ns = (client.namespace && client.namespace.prefix) || "";
  const d = info.delimiter || "/";
  const path = role === "eshop" ? `${ns}${ESHOP_PATH.join(d)}` : `${ns}Archives`;
  if (role === "eshop") await client.mailboxCreate(`${ns}${ESHOP_PATH[0]}`).catch(() => {});
  await client.mailboxCreate(path).catch(() => {});
  info.folders[role] = path;
  return path;
}

/**
 * Applique une action à un e-mail dans la vraie boîte. Retourne les nouveaux
 * libellés et la nouvelle position IMAP.
 */
async function imapApplyAction(cfg, msg, action, {folder} = {}) {
  const loc = msg.imap || {};
  if (!loc.folder || !loc.uid) throw new Error("Position IMAP inconnue pour cet e-mail.");
  return withImap(cfg, async (client) => {
    const info = await listFolders(client);
    const lock = await client.getMailboxLock(loc.folder);
    try {
      if (loc.uidValidity && String(client.mailbox.uidValidity) !== String(loc.uidValidity)) {
        throw new Error("La boîte a été réorganisée : rechargez la page.");
      }
      if (action === "mark_read") {
        await client.messageFlagsAdd(String(loc.uid), ["\\Seen"], {uid: true});
        return {labels: simulateLabels(msg.labels || [], "mark_read"), imap: loc};
      }
      // eShop (retour de Carine, 07/12) : SON dossier « 08 Ventes › eshop »,
      // jamais un dossier créé par l'application.
      if (action === "file_eshop" && !info.folders.eshop) {
        throw new Error("Dossier eShop introuvable dans votre messagerie (attendu : un dossier « eshop » sous « Ventes »).");
      }
      const dest = (action === "move" ? info.list.map((b) => b.path).find((p) => p === folder) : null) ||
        targetFolder(action, info.folders) ||
        (action === "archive" ? await ensureFolder(client, info, "archive") : null);
      if (!dest) throw new Error(`Dossier introuvable pour l'action « ${action} ».`);
      if (action !== "trash") await client.messageFlagsAdd(String(loc.uid), ["\\Seen"], {uid: true}).catch(() => {});
      const res = await client.messageMove(String(loc.uid), dest, {uid: true});
      const newUid = res && res.uidMap && res.uidMap.get ? res.uidMap.get(Number(loc.uid)) : null;
      return {
        labels: action === "move" || action === "file_eshop" ? moveLabels(msg.labels, dest) : simulateLabels(msg.labels || [], action),
        imap: {folder: dest, uid: newUid || null, uidValidity: res && res.uidValidity ? String(res.uidValidity) : null},
      };
    } finally {
      lock.release();
    }
  });
}

/**
 * Envoie un e-mail déjà construit (RFC 822) par SMTP, puis en range un double
 * dans « Envoyés » (OVH ne le fait pas pour les envois SMTP).
 * La ligne Bcc n'est JAMAIS transmise aux destinataires.
 */
async function smtpSendRaw(cfg, raw, {from, recipients}) {
  // eslint-disable-next-line global-require
  const nodemailer = require("nodemailer");
  const transport = nodemailer.createTransport({
    host: cfg.smtp.host,
    port: cfg.smtp.port,
    secure: cfg.smtp.port === 465,
    // Port 587 (OVH E-mail Pro) : chiffrement STARTTLS obligatoire, jamais en clair.
    requireTLS: cfg.smtp.port !== 465,
    auth: {user: cfg.user, pass: cfg.password},
  });
  const wire = raw.replace(/^Bcc: .*\r\n/im, "");
  await transport.sendMail({envelope: {from, to: recipients}, raw: wire});
  await withImap(cfg, async (client) => {
    const {folders} = await listFolders(client);
    if (folders.sent) await client.append(folders.sent, raw, ["\\Seen"]);
  }).catch(() => {});
}

/** Range un brouillon dans « Brouillons ». */
async function imapSaveDraft(cfg, raw) {
  return withImap(cfg, async (client) => {
    const {folders} = await listFolders(client);
    if (!folders.drafts) throw new Error("Dossier « Brouillons » introuvable.");
    await client.append(folders.drafts, raw, ["\\Draft", "\\Seen"]);
  });
}

/** Libellés après un classement dans un dossier : hors boîte de réception, lu. */
function moveLabels(labels = [], folder) {
  return [...labels.filter((l) => l !== "INBOX" && l !== "UNREAD" && !String(l).startsWith("folder:")), `folder:${folder}`];
}

module.exports = {
  ESHOP_LABEL,
  classifyFolders,
  moveLabels,
  MAX_SOURCE_BYTES,
  docIdFor,
  threadIdFor,
  labelsFor,
  resolveFolders,
  toMessageDoc,
  readableText,
  targetFolder,
  withImap,
  listFolders,
  imapApplyAction,
  smtpSendRaw,
  imapSaveDraft,
};
