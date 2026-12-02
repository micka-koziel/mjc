/**
 * Quelle « prise » de messagerie utilise l'instance (functions/.env) :
 *   MAILBOX_PROVIDER=simulated  → boîte de démonstration (Firestore seul) ;
 *   MAILBOX_PROVIDER=imap (ou ovh) → vraie boîte IMAP/SMTP (OVH pour MJC) ;
 *   sinon                        → Gmail (connecteur hérité de Trendl).
 *
 * MAILBOX_READ_ONLY=true (IMAP) : l'application lit et analyse la vraie
 * boîte, mais n'y écrit rien (ni envoi, ni suppression, ni rangement) —
 * période de vérification avant d'ouvrir les actions.
 */
function mailboxProvider(env = process.env) {
  const v = String(env.MAILBOX_PROVIDER || "").trim().toLowerCase();
  if (v === "simulated") return "simulated";
  if (v === "imap" || v === "ovh") return "imap";
  return "gmail";
}

function isImapMailbox(env = process.env) {
  return mailboxProvider(env) === "imap";
}

function isReadOnlyMailbox(env = process.env) {
  return isImapMailbox(env) && String(env.MAILBOX_READ_ONLY || "").trim().toLowerCase() === "true";
}

const READ_ONLY_ERROR = "Boîte en lecture seule pendant la vérification : envoyer, supprimer et ranger seront activés très bientôt.";

/**
 * Secrets à déclarer sur une fonction qui touche la messagerie.
 * Toujours les mêmes, quelle que soit la prise : au moment du déploiement,
 * Firebase liste les fonctions SANS lire functions/.env, donc un choix selon
 * MAILBOX_PROVIDER donnait la mauvaise liste (mot de passe OVH absent).
 * Les secrets Gmail existent avec une valeur factice tant que Gmail ne sert pas.
 */
function mailboxSecrets() {
  return ["OVH_MAIL_PASSWORD", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"];
}

/** Réglages IMAP/SMTP (non secrets) ; le mot de passe vient de Secret Manager. */
function imapConfig(env = process.env) {
  const address = String(env.MAILBOX_ADDRESS || "").trim().toLowerCase();
  const host = String(env.IMAP_HOST || "").trim();
  return {
    address,
    user: String(env.MAILBOX_USER || address).trim(),
    password: env.OVH_MAIL_PASSWORD || "",
    fromName: String(env.MAILBOX_FROM_NAME || "").trim(),
    imap: {host, port: Number(env.IMAP_PORT || 993)},
    smtp: {host: String(env.SMTP_HOST || host).trim(), port: Number(env.SMTP_PORT || 465)},
    importDays: Math.max(0, Math.min(90, Number(env.MAILBOX_IMPORT_DAYS || 30))),
  };
}

module.exports = {mailboxProvider, isImapMailbox, isReadOnlyMailbox, READ_ONLY_ERROR, mailboxSecrets, imapConfig};
