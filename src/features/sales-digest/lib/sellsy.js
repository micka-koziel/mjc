/**
 * Notifications Sellsy (« [Notification Sellsy] … ») : lecture et résumé de
 * l'activité de l'équipe commerciale. Fonctions PURES, sans IA : les
 * notifications sont très structurées, un lecteur exact est plus fiable et
 * gratuit.
 *
 * Demandé par Carine (cahier de tests du 27/11/2026) : un résumé par
 * personne, ce qui la concerne, puis suppression des notifications après
 * validation ; les opportunités passées « En retard » (envoyées vers 4 h)
 * sont supprimées d'office.
 *
 * La détection (isSellsyNotification, isOverdueNotice) existe aussi côté
 * fonctions : functions/lib/sales-notifications.js (test de parité).
 */

const SUBJECT_RE = /^\s*\[notification sellsy\]/i;
const OVERDUE_RE = /a pass[ée] l'opportunit[ée] de .+? [àa] en retard/i;

// « Nouvelle alerte Sellsy » : pense-bêtes de la titulaire, jamais mêlés aux
// notifications d'équipe (incident du 07/12). Parité : functions/lib/sales-notifications.js.
const ALERT_RE = /^\s*nouvelle alerte sellsy\b/i;

export function isSellsyAlert(m) {
  return ALERT_RE.test(String(m?.subject || ''));
}

export function isSellsyNotification(m) {
  if (isSellsyAlert(m)) return false;
  return SUBJECT_RE.test(String(m?.subject || '')) || /@sellsy\.com/i.test(String(m?.from || ''));
}

export function isOverdueNotice(m) {
  return isSellsyNotification(m) && OVERDUE_RE.test(String(m?.bodyText || m?.snippet || ''));
}

const norm = (s) => String(s || '').replace(/[  ]/g, ' ').replace(/’/g, "'");

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const TYPES = 'Opportunit[ée]|Devis|Soci[ée]t[ée]|Contact|E-?mail|Facture|Avoir|Commande|T[âa]che|Paiement|Document';
const LABELS = 'Contact|Client|Soci[ée]t[ée]|Opportunit[ée]|Devis|Nom|Facture|Sujet e-?mail';

/**
 * Les vraies notifications (HTML de Sellsy relevé par IMAP) arrivent souvent
 * en texte « collé » : « Nouvel évènement: ContactLaura Passa a créé le
 * contactContact : Clément … Voir le contact ». On remet un retour à la ligne
 * entre les blocs avant de lire. Sans effet sur un texte déjà propre.
 */
export function normalizeSellsyText(raw) {
  let t = norm(raw).replace(/&(lt|gt|amp|quot|#39|nbsp);/g, (e) => ENTITIES[e]);
  t = t.replace(new RegExp(`(Nouvel [ée]v[èe]nement\\s*:\\s*(?:${TYPES}))(?=\\S)`, 'g'), '$1\n');
  t = t.replace(new RegExp(`(?<=\\S)(?=(?:${LABELS})\\s*:)`, 'g'), '\n');
  t = t.replace(/\s*(Voir (?:le |la |l'|les )\S+|Param[ée]trer les e-?mails de notification|Envoy[ée] pour Mon jardin chocolat[ée]|\{#nopa#\})/g, '\n$1');
  t = t.replace(/\s+(?=Soci[ée]t[ée]\s*:[^\n]*\nVoir)/g, '\n');
  t = t.replace(/\s+(?=De\s*:\s*[^\n]{1,160}?Envoy[ée]\s*:)/g, '\n');
  t = t.replace(/\s+(?=Envoy[ée] le \d)/g, '\n');
  return t;
}
const field = (text, label) => {
  const m = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'mi').exec(text);
  return m ? m[1].trim() : null;
};

const RELANCE_RE = /petit message|v[ée]rifier que vous avez bien|avez-vous eu (le temps|des nouvelles)|revenir vers (moi|nous)|eu des nouvelles/i;
const WIN_RE = /sign[ée]|lancer la commande|parti en fabrication|merci pour votre confiance/i;
const GREETING_RE = /^(bonjour|bonsoir|madame|monsieur|merci|hello|re,|c'est)/i;

/** Texte propre du commentaire : sans l'e-mail cité en dessous (« De : … »). */
function ownComment(comment) {
  const cut = comment.search(/^De\s*:/m);
  return (cut >= 0 ? comment.slice(0, cut) : comment).trim();
}

function commentKind(text) {
  if (RELANCE_RE.test(text)) return 'relance';
  if (text.length < 180 && !GREETING_RE.test(text)) return 'note';
  return 'message';
}

/** Phrase qui mentionne Carine (ce qu'on attend d'elle), sinon null. */
function sentenceFor(text, name) {
  if (!name) return null;
  const re = new RegExp(`\\b${name}\\b`, 'i');
  const parts = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const hit = parts.find((s) => re.test(s));
  if (!hit) return null;
  // « Ma collègue Carine, en copie de ce message, vous enverra… » → « vous enverra… »
  const short = hit.replace(new RegExp(`^(ma|mon|notre) coll[eè]gue ${name},?\\s*(en copie (de|du) (ce|cet) (message|mail|e-mail),?\\s*)?`, 'i'), '');
  return short === hit ? hit : `… ${short}`;
}

/**
 * @param {object} m message (subject, bodyText, threadId, id, receivedAt)
 * @param {{ownerFirstName?: string}} [opts]
 */
export function parseSellsy(m, { ownerFirstName = 'Carine' } = {}) {
  const subject = norm(m.subject).replace(SUBJECT_RE, '').trim();
  const text = normalizeSellsyText(m.bodyText || m.snippet);
  const base = { id: m.id, threadId: m.threadId || m.id, subject, event: 'autre', actor: null, client: null };
  base.client = field(text, 'Client') || field(text, 'Société') || (/pour le client (.+)$/i.exec(subject)?.[1] ?? null);

  let r;
  if ((r = /^(.+?) a ajout[ée] le commentaire\s*:/m.exec(text))) {
    const start = r.index + r[0].length;
    const end = text.search(/^Soci[ée]t[ée]\s*:/m);
    // Le texte complet garde l'e-mail du client cité (« devis signé ») ;
    // la demande faite à Carine se lit dans le seul texte de l'équipe.
    const full = text.slice(start, end > start ? end : undefined).trim();
    const comment = ownComment(full);
    const forYou = sentenceFor(comment, ownerFirstName);
    return { ...base, event: 'commentaire', actor: r[1].trim(), kind: commentKind(comment), comment, win: WIN_RE.test(full), forYou, client: field(text, 'Société') || base.client || subject };
  }
  if ((r = /^(.+?) a pass[ée] l'opportunit[ée] de (.+?) [àa] (.+)$/m.exec(text))) {
    return { ...base, event: 'etape', actor: r[1].trim(), from: r[2].trim(), to: r[3].trim(), overdue: /en retard/i.test(r[3]), ref: field(text, 'Opportunit[ée]') };
  }
  if ((r = /^(.+?) a chang[ée] l'[ée]tape de l'opportunit[ée] de (.+?) [àa] (.+)$/m.exec(text))) {
    return { ...base, event: 'etape', actor: r[1].trim(), from: r[2].trim(), to: r[3].trim(), overdue: false, ref: field(text, 'Opportunit[ée]') };
  }
  if ((r = /^(.+?) a cr[ée]{2} (le devis|l'opportunit[ée]|le contact|la facture)/m.exec(text))) {
    const kind = /devis/.test(r[2]) ? 'devis' : /opportunit/.test(r[2]) ? 'opportunite' : /contact/.test(r[2]) ? 'contact' : 'facture';
    const ref = field(text, 'Devis') || field(text, 'Opportunit[ée]') || field(text, 'Contact') || field(text, 'Facture');
    return { ...base, event: kind, actor: r[1].trim(), ref, name: field(text, 'Nom'), client: kind === 'contact' ? null : base.client };
  }
  if ((r = /^(.+?) a ouvert l'e-?mail/m.exec(text))) {
    const who = r[1].split(',').map((s) => s.trim()).filter((s) => s && !new RegExp(`^${ownerFirstName}\\b`, 'i').test(s));
    const doc = (field(text, 'Sujet e-?mail') || subject).replace(/^.*?(Devis|Facture)\b.*?n°\s*/i, '$1 ').trim();
    return { ...base, event: 'ouverture', actor: null, openers: who, doc, client: null };
  }
  return base;
}

const COUNT_LABELS = [
  ['devis', 'devis', 'devis'],
  ['opportunite', 'opportunité', 'opportunités'],
  ['contact', 'contact', 'contacts'],
  ['facture', 'facture', 'factures'],
  ['relance', 'relance', 'relances'],
  ['message', 'message client', 'messages clients'],
  ['note', 'note', 'notes'],
  ['etape', 'étape avancée', 'étapes avancées'],
];

/**
 * Résumé de l'équipe commerciale à partir des notifications présentes.
 * @param {object[]} messages messages de la boîte de réception
 * @returns {{ids: string[], overdueIds: string[], people: object[], wins: object[], forYou: object[], opens: object[]}}
 */
export function buildSalesDigest(messages = [], opts = {}) {
  const ids = [];
  const overdueIds = [];
  const byPerson = new Map();
  const wins = [];
  const forYou = [];
  const opens = new Map();
  const sorted = [...messages].filter(isSellsyNotification).sort((a, b) => toMs(a.receivedAt) - toMs(b.receivedAt));
  for (const m of sorted) {
    ids.push(m.id);
    const n = parseSellsy(m, opts);
    if (n.event === 'etape' && n.overdue) {
      overdueIds.push(m.id);
      continue;
    }
    if (n.event === 'ouverture') {
      for (const who of n.openers) {
        const key = `${who}|${n.doc}`;
        const prev = opens.get(key);
        opens.set(key, { who, doc: n.doc, times: (prev?.times || 0) + 1, threadId: n.threadId });
      }
      continue;
    }
    if (!n.actor) continue;
    if (!byPerson.has(n.actor)) byPerson.set(n.actor, { name: n.actor, counts: {}, clients: new Set(), items: {} });
    const p = byPerson.get(n.actor);
    const key = n.event === 'commentaire' ? n.kind : n.event;
    p.counts[key] = (p.counts[key] || 0) + 1;
    // Détail demandé par Carine (29/11) : qui se cache derrière chaque chiffre,
    // avec l'accès à la notification d'origine.
    (p.items[key] ||= []).push({ label: itemLabel(n), threadId: n.threadId });
    if (n.client) p.clients.add(n.client);
    if (n.event === 'commentaire' && n.win) wins.push({ client: n.client, actor: n.actor, threadId: n.threadId });
    if (n.event === 'commentaire' && n.forYou) forYou.push({ client: n.client, actor: n.actor, text: n.forYou, threadId: n.threadId, at: m.receivedAt });
  }
  const people = [...byPerson.values()]
    .map((p) => ({ name: p.name, counts: p.counts, items: p.items, clients: [...p.clients], total: Object.values(p.counts).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);
  const period = sorted.length ? { from: toMs(sorted[0].receivedAt), to: toMs(sorted[sorted.length - 1].receivedAt) } : null;
  return { ids, overdueIds, people, wins: dedupeBy(wins, 'client'), forYou, opens: [...opens.values()], period };
}

function itemLabel(n) {
  if (n.event === 'contact') return n.ref || n.subject;
  if (n.event === 'etape') return `${n.client || n.subject} (${n.from} → ${n.to})`;
  if (n.event === 'opportunite' && n.name) return `${n.client || n.subject} · ${n.name}`;
  return n.client || n.subject;
}

/** Catégories d'activité, dans l'ordre d'affichage : [clé, singulier, pluriel]. */
export const ACTIVITY_KINDS = COUNT_LABELS;

/** « 6 devis, 5 opportunités, 4 contacts… » (ordre fixe, zéros omis). */
export function describeCounts(counts = {}) {
  return COUNT_LABELS.filter(([k]) => counts[k])
    .map(([k, one, many]) => `${counts[k]} ${counts[k] > 1 ? many : one}`)
    .join(', ');
}

function dedupeBy(list, key) {
  const seen = new Set();
  return list.filter((x) => (seen.has(x[key]) ? false : (seen.add(x[key]), true)));
}

function toMs(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}
