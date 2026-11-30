/**
 * Commande fournisseur par e-mail (demande de Carine : « je passe beaucoup de
 * commandes très similaires… un bouton qui génère le mail de commande »).
 *
 * L'IA rédige l'e-mail à partir de la demande en quelques mots ET des
 * dernières commandes envoyées à ce fournisseur (même ton, mêmes précisions
 * récurrentes, même signature). Fonctions PURES, testées.
 */
const {z} = require("zod");

const MAX_EXAMPLES = 3;

const requestSchema = z.object({
  action: z.enum(["draft", "send"]),
  supplier: z.object({
    name: z.string().trim().min(1).max(60),
    email: z.string().trim().toLowerCase().email().max(120),
    to: z.array(z.string().trim().toLowerCase().email().max(120)).max(5).optional().default([]),
    cc: z.array(z.string().trim().toLowerCase().email().max(120)).max(5).optional().default([]),
    contact: z.string().trim().max(60).optional().default(""),
    note: z.string().trim().max(300).optional().default(""),
  }),
  request: z.string().trim().max(1500).optional().default(""),
  subject: z.string().trim().max(200).optional().default(""),
  body: z.string().trim().max(6000).optional().default(""),
});

const draftSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(6000),
  alerte: z.string().trim().max(400).optional().nullable(),
});

const TOOL_ORDER = {
  name: "rediger_commande",
  description: "Rédige l'e-mail de commande au fournisseur.",
  input_schema: {
    type: "object",
    properties: {
      subject: {type: "string", description: "Objet court, dans le style des commandes précédentes (ex. « Impression 300 livrets svp »)."},
      body: {type: "string", description: "Corps complet de l'e-mail, signature comprise, en texte brut."},
      alerte: {type: "string", description: "Facultatif. Remarque pour la dirigeante, PAS dans l'e-mail : seulement si la consigne propre à ce fournisseur s'applique (ex. seuil de remise non atteint). Une phrase."},
    },
    required: ["subject", "body"],
  },
};

const SYSTEM_ORDER = `Tu rédiges un e-mail de commande à un fournisseur, au nom de la dirigeante d'une petite entreprise.
Règles :
- Reprends exactement le ton, la longueur, les formules d'ouverture et de clôture et la signature des commandes précédentes à ce fournisseur.
- Reprends les précisions habituelles des commandes précédentes (formats, papiers, quantités types…) seulement si la demande ne dit pas autre chose et qu'elles concernent le même produit.
- N'invente ni prix, ni délai, ni date, ni information absente de la demande ou des commandes précédentes.
- Si les commandes précédentes mentionnent un fichier joint pour ce type de produit, écris « fichier ci-joint ».
- Si une consigne propre à ce fournisseur est donnée, applique-la et, si elle mérite l'attention de la dirigeante (ex. seuil de remise non atteint), dis-le dans "alerte", jamais dans l'e-mail.
- Texte brut, sans mise en forme. Réponds uniquement par l'outil "rediger_commande".`;

const lower = (s) => String(s || "").toLowerCase();
const recipientsOf = (m) => (Array.isArray(m.to) ? m.to : [m.to]).map(lower).join(" ");
const msOf = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : typeof v === "number" ? v : Date.parse(v) || 0);

/** Dernières commandes ENVOYÉES à ce fournisseur (une de ses adresses), la plus récente en dernier. */
function pickExamples(messages = [], email, max = MAX_EXAMPLES) {
  const emails = (Array.isArray(email) ? email : [email]).map(lower).filter(Boolean);
  return messages
      .filter((m) => Array.isArray(m.labels) && m.labels.includes("SENT") && emails.some((e) => recipientsOf(m).includes(e)))
      .sort((a, b) => msOf(a.receivedAt) - msOf(b.receivedAt))
      .slice(-max);
}

function buildOrderUser({supplier, request, examples}) {
  const ex = examples.length ?
    examples.map((m, i) => `--- Commande précédente ${i + 1}\nObjet : ${m.subject || ""}\n${String(m.bodyText || "").slice(0, 1500)}`).join("\n\n") :
    "(aucune commande précédente à ce fournisseur : style simple, poli et bref)";
  const who = supplier.contact ? `\nInterlocuteur(s) à saluer : ${supplier.contact}` : "";
  const note = supplier.note ? `\nConsigne de la dirigeante pour ce fournisseur : ${supplier.note}` : "";
  return `Fournisseur : ${supplier.name} <${supplier.email}>${who}${note}

Commandes précédentes à ce fournisseur :
${ex}

Demande de la dirigeante pour cette nouvelle commande :
${request || "(pas de précision : reprendre la dernière commande à l'identique)"}`;
}

module.exports = {requestSchema, draftSchema, TOOL_ORDER, SYSTEM_ORDER, pickExamples, buildOrderUser, MAX_EXAMPLES};
