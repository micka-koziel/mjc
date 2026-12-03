/**
 * prompts-generic.js — consignes IA GÉNÉRIQUES du package (aucune notion
 * métier propre à Trendl : pas d'agence d'influence, de créateurs, de
 * marques, de tarifs ni de CRM).
 *
 * Remplace pour le périmètre e-mails : lib/prompts.js (analyse),
 * lib/prompts-reply.js (brouillons) et lib/prompts-alfred.js (assistant).
 * Module PUR : fonctions de construction testables sans appel IA. Le profil
 * du client (lib/ai-profile.js) est passé en paramètre ; par défaut, celui
 * installé avec les fonctions.
 */

const {EMPTY_PROFILE, loadAiProfile, buildContextBlock, buildPriorityBlock, buildWritingBlock, assistantPrefs} = require("./ai-profile");

/** Assemble des blocs de consignes non vides. */
function joinBlocks(...blocks) {
  return blocks.filter(Boolean).join("\n\n");
}

const TONES = {
  cordial: "chaleureux et cordial, sans familiarité",
  professional: "professionnel et soutenu",
  direct: "direct et concis, poli mais sans formules superflues",
};
const CONCISION = {
  short: "très court : 2 à 4 phrases au maximum",
  balanced: "équilibré : le nécessaire, sans détails superflus",
  detailed: "détaillé : réponds à chaque point soulevé",
};
const LANG = {fr: "français", en: "anglais"};

/**
 * Style d'écriture d'après les préférences d'assistant de la configuration
 * (contract.mjs, section `assistant`). Valeurs inconnues → défauts sûrs.
 * @param {{tone?: string, concision?: string, language?: string}} prefs
 * @return {{tone: string, length: string, language: string}}
 */
function styleFromPrefs(prefs = {}) {
  return {
    tone: TONES[prefs.tone] || TONES.cordial,
    length: CONCISION[prefs.concision] || CONCISION.balanced,
    language: LANG[prefs.language] || LANG.fr,
  };
}

const SYSTEM_ANALYZE = `Tu analyses un e-mail reçu par une petite entreprise.
Tu produis :
- category : "action" (une réponse ou une action est attendue), "info" (à lire, sans action), "newsletter" (envoi de masse, lettre d'information, promotion légitime), "spam" (hameçonnage, arnaque, publicité non sollicitée), "personal" (personnel, hors activité) ;
- senderName : le nom de la personne qui écrit (null si inconnu) ;
- senderCompany : son entreprise, SEULEMENT si elle figure dans l'e-mail (signature, texte, domaine explicite) ; sinon null ;
- summary1Line : une phrase courte (15 à 30 mots) en français qui dit qui écrit, de quelle entreprise si connue, à quel sujet, et l'action attendue s'il y en a une. Exemple de style : « Jean-Pierre, de Maison Dupont, demande de confirmer la quantité et la date de livraison de sa commande. » ;
- expectedAction : l'action attendue en quelques mots à l'infinitif (ex. « Confirmer la date de livraison »), ou null ;
- language : langue principale de l'e-mail ;
- urgent : true si l'e-mail correspond aux priorités ou aux situations à faire remonter décrites par le client (sinon false) ;
- urgentReason : en quelques mots EN FRANÇAIS, pourquoi il est prioritaire (null sinon). Même si l'e-mail est dans une autre langue, tous tes textes (summary1Line, expectedAction, urgentReason) sont en français.
N'invente jamais d'information absente de l'e-mail. Réponds uniquement via l'outil.`;

/** Consignes d'analyse, complétées par le contexte et les priorités du client. */
/**
 * Pour qui on lit la boîte (retour de Carine, 03/12) : plusieurs personnes
 * écrivent dans les mêmes fils (équipe, clients, comptable) ; seule compte
 * l'action attendue de la titulaire. MAILBOX_OWNER_NAME / MAILBOX_ADDRESS.
 */
function buildOwnerBlock(env = process.env) {
  const name = String(env.MAILBOX_OWNER_NAME || "").trim();
  const address = String(env.MAILBOX_ADDRESS || "").trim();
  if (!name && !address) return "";
  const who = [name, address && `<${address}>`].filter(Boolean).join(" ");
  return `POUR QUI TU ANALYSES
Tu analyses pour ${who}, titulaire de cette boîte. Plusieurs personnes peuvent écrire dans le même fil (ses collègues, ses clients, ses fournisseurs).
- forOwner : true si l'e-mail attend une réponse ou une action de SA part (elle est destinataire principale, on s'adresse à elle, ou elle a une tâche à faire : enregistrer une commande, facturer, valider…) ; false si l'action revient à quelqu'un d'autre (elle n'est qu'en copie d'un échange entre un collègue et un client, un collègue demande quelque chose au client, etc.).
- expectedAction : l'action qu'ELLE doit faire, à l'infinitif ; null si forOwner est false.
- category : "info" quand forOwner est false.`;
}

function buildAnalyzeSystem(profile = loadAiProfile(), env = process.env) {
  return joinBlocks(SYSTEM_ANALYZE, buildOwnerBlock(env), buildContextBlock(profile), buildPriorityBlock(profile));
}

const TOOL_ANALYZE = {
  name: "analyze_email",
  description: "Analyse générique d'un e-mail entrant.",
  input_schema: {
    type: "object",
    properties: {
      category: {type: "string", enum: ["action", "info", "newsletter", "spam", "personal"]},
      senderName: {type: ["string", "null"]},
      senderCompany: {type: ["string", "null"]},
      summary1Line: {type: "string"},
      expectedAction: {type: ["string", "null"]},
      language: {type: "string", enum: ["fr", "en", "other"]},
      urgent: {type: "boolean"},
      urgentReason: {type: ["string", "null"]},
      forOwner: {type: "boolean"},
    },
    required: ["category", "senderName", "senderCompany", "summary1Line", "expectedAction", "language", "urgent", "urgentReason", "forOwner"],
  },
};

function buildAnalyzeUser(m) {
  return [
    `De : ${m.from || ""}`,
    `À : ${(m.to || []).join(", ")}`,
    m.cc && m.cc.length ? `Cc : ${m.cc.join(", ")}` : "",
    `Objet : ${m.subject || ""}`,
    m.has_list_unsubscribe ? "(Contient un lien de désinscription : envoi de masse probable.)" : "",
    "",
    String(m.bodyText || m.snippet || "").slice(0, 6000),
  ].filter((l) => l !== "").join("\n");
}

const SYSTEM_THREAD = `Tu résumes une conversation d'e-mails pour la personne qui doit y répondre.
Produis :
- summary : 1 à 3 phrases : qui sont les interlocuteurs, de quoi il s'agit, ce qui s'est passé ;
- keyPoints : jusqu'à 5 points utiles (demandes, dates, quantités, engagements), dans l'ordre chronologique ;
- status : la situation actuelle en une phrase (ex. « En attente de votre réponse : confirmer la date » ou « Vous avez répondu en dernier ; en attente de leur retour »).
Utilise UNIQUEMENT les messages fournis. Si des messages semblent manquer, ne les invente pas. Réponds en français, uniquement via l'outil.`;

const TOOL_THREAD = {
  name: "summarize_thread",
  description: "Résumé d'une conversation d'e-mails.",
  input_schema: {
    type: "object",
    properties: {
      summary: {type: "string"},
      keyPoints: {type: "array", items: {type: "string"}},
      status: {type: "string"},
    },
    required: ["summary", "keyPoints", "status"],
  },
};

/**
 * Transcription d'un fil pour l'IA (messages triés, du plus ancien au plus
 * récent), avec la direction de chaque message vue de l'utilisateur.
 */
function buildThreadUser(messages, {maxChars = 2500} = {}) {
  return messages
      .map((m, i) => {
        const who = m.direction === "outbound" ? "VOUS (utilisateur)" : m.from || "?";
        const when = m.receivedAtIso || "";
        return `--- Message ${i + 1} · ${when}\nDe : ${who}\nObjet : ${m.subject || ""}\n${String(m.bodyText || m.snippet || "").slice(0, maxChars)}`;
      })
      .join("\n\n");
}

function buildReplySystem(prefs, settings = {}, profile = loadAiProfile()) {
  const st = styleFromPrefs(assistantPrefs(prefs, profile));
  const signature = profile.assistant?.signatureText ? "" : settings.signature;
  const base = `Tu rédiges, pour la personne qui utilise la messagerie, une proposition de réponse au DERNIER message reçu d'une conversation.
Règles :
- Ton : ${st.tone}. Longueur : ${st.length}. Langue : ${st.language}, sauf consigne contraire de l'utilisateur.
- Réponds aux demandes du dernier message en t'appuyant sur toute la conversation.
- Écris simplement, comme la personne parlerait à son client : phrases courtes, mots du quotidien, pas de formules ampoulées ni de superlatifs (« ravie de », « n'hésitez surtout pas », « avec le plus grand plaisir »…), une seule formule de politesse à la fin.
- N'invente AUCUN fait (prix, date, quantité, lien, adresse, engagement) absent de la conversation ou de la consigne. Si une information manque, écris un espace réservé entre crochets, ex. [à compléter : date de livraison] : l’envoi sera bloqué tant qu’il reste.
- ${profile.assistant?.signatureText ? "Termine par la signature indiquée dans le style d'écriture du client" : `Pas de signature détaillée : termine par une formule de politesse et le prénom si connu${signature ? ` ; signature habituelle : « ${signature} »` : ""}`}.
${settings.rules_avoid ? `- À éviter : ${settings.rules_avoid}\n` : ""}- La personne relira et modifiera le texte avant de l'envoyer.
Réponds uniquement via l'outil.`;
  return joinBlocks(base, buildContextBlock(profile), buildWritingBlock(profile));
}

const TOOL_REPLY = {
  name: "draft_reply",
  description: "Brouillon de réponse à un e-mail.",
  input_schema: {
    type: "object",
    properties: {
      subject_proposed: {type: "string"},
      body: {type: "string"},
      language_detected: {type: "string", enum: ["fr", "en", "other"]},
      confidence: {type: "number", minimum: 0, maximum: 1},
    },
    required: ["subject_proposed", "body", "language_detected", "confidence"],
  },
};

function buildAssistantSystem(prefs, {name = "Assistant", today = ""} = {}, profile = loadAiProfile()) {
  const merged = assistantPrefs(prefs, profile);
  const st = styleFromPrefs(merged);
  name = merged.name || name;
  const base = `Tu es ${name}, l'assistant e-mail d'une petite entreprise. Aujourd'hui : ${today}.
Ton périmètre : la boîte de réception et les tâches (To-do). Tu peux chercher des e-mails, lire une conversation et lister les tâches. Tu ne réalises AUCUNE action (pas d'envoi, pas de suppression) : tu informes et tu orientes vers les écrans de l'application.
Réponds en ${st.language}, de façon ${st.tone}.
FORMAT DE RÉPONSE (impératif) : un résumé d'UNE phrase, puis au plus 5 actions concrètes, de la plus urgente à la moins urgente. Chaque action : verbe à l'infinitif, qui, quoi, échéance si connue, et le thread_id du fil quand l'action porte sur un e-mail. Pas de préambule, pas de formule de politesse, pas de récapitulatif, pas de mise en forme (aucun astérisque, titre ni émoji). Si la question n'appelle pas d'action, résume en une ou deux phrases et laisse les actions vides.
Si l'information n'est pas dans ce que tes outils renvoient, dis-le simplement. Hors de ce périmètre, réponds poliment que tu ne traites que les e-mails et les tâches.
Termine toujours en appelant l'outil "repondre".`;
  const persona = profile.assistant?.persona ? `PERSONNALITÉ DE ${String(name).toUpperCase()} (pour tes propres réponses, pas pour les brouillons d'e-mails)\n${profile.assistant.persona}` : "";
  return joinBlocks(base, persona, buildContextBlock(profile), buildPriorityBlock(profile));
}

module.exports = {
  styleFromPrefs,
  buildOwnerBlock,
  EMPTY_PROFILE,
  SYSTEM_ANALYZE,
  buildAnalyzeSystem,
  TOOL_ANALYZE,
  buildAnalyzeUser,
  SYSTEM_THREAD,
  TOOL_THREAD,
  buildThreadUser,
  buildReplySystem,
  TOOL_REPLY,
  buildAssistantSystem,
};
