/**
 * Cloud Functions du package KHentik — périmètre e-mails uniquement.
 * Extraites de trendl-app/functions/index.js (environ 110 fonctions dont
 * CRM, recouvrement, créateurs, prospection, veille… non reprises).
 */
const {setGlobalOptions} = require("firebase-functions");

setGlobalOptions({maxInstances: 10});

require("./lib/sentry").initSentry();

// Boîte de DÉMONSTRATION (MAILBOX_PROVIDER=simulated) : jeu d'e-mails fictifs
// du client, remis à neuf à la demande. Refusé sur une vraie boîte.
// Les fonctions Gmail restent toujours exportées : le choix de la boîte se
// fait à l'exécution (l'outil de déploiement ne lit pas functions/.env au
// moment de lister les fonctions) ; en mode simulé, elles ne font rien.
exports.resetDemoMailbox = require("./demo/resetDemoMailbox").resetDemoMailbox;

// Accès à l'application : l'administrateur (ADMIN_EMAILS) invite ou retire des personnes.
exports.manageAccess = require("./admin/manageAccess").manageAccess;

// Réglages de l'assistant (priorités, réponses), modifiables dans l'application.
exports.assistantSettings = require("./settings/assistantSettings").assistantSettings;

// Commande fournisseur rédigée par l'IA à partir des commandes précédentes.
exports.supplierOrder = require("./orders/supplierOrder").supplierOrder;

// Vraie boîte IMAP (OVH) : relève toutes les 2 minutes + à la demande.
exports.syncMailbox = require("./mailbox/syncMailbox").syncMailbox;
exports.syncMailboxNow = require("./mailbox/syncMailbox").syncMailboxNow;
exports.mailboxFolders = require("./mailbox/mailboxFolders").mailboxFolders;
exports.mailboxFolderMessages = require("./mailbox/mailboxFolders").mailboxFolderMessages;

// Compteur de dépense IA (clé Anthropic en service, mois, plafond).
exports.aiUsage = require("./admin/aiUsage").aiUsage;

// Connexion Gmail (OAuth) — repris
exports.initOAuth = require("./oauth/initOAuth").initOAuth;
exports.callbackOAuth = require("./oauth/callbackOAuth").callbackOAuth;

// Réception des e-mails (Pub/Sub Gmail) — repris
// ingestEmail (Pub/Sub Gmail) retiré le 04/12 : boîte OVH, et transport Pub/Sub facturé.
exports.startWatch = require("./ingest/startWatch").startWatch;
// renewWatch / checkIngestionHealth (Gmail) retirés le 04/12 : boîte OVH,
// tâches planifiées facturées pour rien.

// Analyse IA : plus de déclencheur Firestore (incident coût du 04/12) —
// la relève syncMailbox appelle analyzePending().

// Mailbox — repris / adapté
exports.applyGmailAction = require("./ai/applyGmailAction").applyGmailAction;
exports.searchMailbox = require("./ai/searchMailbox").searchMailbox;
exports.summarizeRecentEmails = require("./ai/summarizeRecentEmails").summarizeRecentEmails;

// Espace de traitement — résumé de fil (ajouté), brouillon (adapté), envoi (repris)
exports.summarizeThread = require("./ai/summarizeThread").summarizeThread;
exports.generateReplyDraft = require("./ai/generateReplyDraft").generateReplyDraft;
exports.sendReplyDraft = require("./ai/sendReplyDraft").sendReplyDraft;

// Assistant conversationnel — adapté (alfredChat sans CRM)
exports.assistantChat = require("./assistants/assistantChat").assistantChat;
