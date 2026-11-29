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
  }),
  request: z.string().trim().max(1500).optional().default(""),
  subject: z.string().trim().max(200).optional().default(""),
  body: z.string().trim().max(6000).optional().default(""),
});

const draftSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(6000),
});

const TOOL_ORDER = {
  name: "rediger_commande",
  description: "Rédige l'e-mail de commande au fournisseur.",
  input_schema: {
    type: "object",
    properties: {
      subject: {type: "string", description: "Objet court, dans le style des commandes précédentes (ex. « Impression 300 livrets svp »)."},
      body: {type: "string", description: "Corps complet de l'e-mail, signature comprise, en texte brut."},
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
- Texte brut, sans mise en forme. Réponds uniquement par l'outil "rediger_commande".`;

const lower = (s) => String(s || "").toLowerCase();
const recipientsOf = (m) => (Array.isArray(m.to) ? m.to : [m.to]).map(lower).join(" ");
const msOf = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : typeof v === "number" ? v : Date.parse(v) || 0);

/** Dernières commandes ENVOYÉES à ce fournisseur, la plus récente en dernier. */
function pickExamples(messages = [], email, max = MAX_EXAMPLES) {
  const e = lower(email);
  return messages
      .filter((m) => Array.isArray(m.labels) && m.labels.includes("SENT") && recipientsOf(m).includes(e))
      .sort((a, b) => msOf(a.receivedAt) - msOf(b.receivedAt))
      .slice(-max);
}

function buildOrderUser({supplier, request, examples}) {
  const ex = examples.length ?
    examples.map((m, i) => `--- Commande précédente ${i + 1}\nObjet : ${m.subject || ""}\n${String(m.bodyText || "").slice(0, 1500)}`).join("\n\n") :
    "(aucune commande précédente à ce fournisseur : style simple, poli et bref)";
  return `Fournisseur : ${supplier.name} <${supplier.email}>

Commandes précédentes à ce fournisseur :
${ex}

Demande de la dirigeante pour cette nouvelle commande :
${request || "(pas de précision : reprendre la dernière commande à l'identique)"}`;
}

module.exports = {requestSchema, draftSchema, TOOL_ORDER, SYSTEM_ORDER, pickExamples, buildOrderUser, MAX_EXAMPLES};
