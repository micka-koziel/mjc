/**
 * Commandes de la boutique en ligne (Odoo) : 4 e-mails par commande.
 *  - « … Commande (Ref S00799) »            → LE mail utile : on le résume, puis
 *                                              on le classe dans « 08 Vente / eshop » ;
 *  - « … Facture (Réf INV/2026/00346) »      ┐
 *  - « Vous avez été assigné à Facture brouillon (S00799) » ├ techniques : supprimés
 *  - « Vous avez été assigné à S00799 »     ┘   après validation.
 * Demande de Carine (cahier de tests du 27/11 et message du 30/11 : avec le
 * mode de livraison). Fonctions PURES, sans IA. Détection identique côté
 * fonctions : functions/lib/sales-notifications.js (test de parité).
 */

export const ESHOP_LABEL = '08 Vente/eshop';

const ORDER_RE = /commande \(ref (S\d{3,})\)/i;
const TECH_RE = /(facture \(r[ée]f inv\/|vous avez [ée]t[ée] assign[ée] [àa] (facture brouillon \()?S\d{3,})/i;

export function isEshopOrder(m) {
  return ORDER_RE.test(String(m?.subject || ''));
}

export function isEshopMail(m) {
  return isEshopOrder(m) || TECH_RE.test(String(m?.subject || ''));
}

const clean = (s) => String(s || '').replace(/[  ﻿​]/g, ' ').replace(/[ \t]+/g, ' ');
const euros = (s) => {
  const n = Number(String(s).replace(/[^\d,-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
/**
 * Valeur d'un libellé (« Total : 57,00 € ») : sur la même ligne, ou sur la
 * ligne suivante quand le HTML range libellé et valeur dans deux cases.
 */
const field = (text, label) => {
  const lines = text.split('\n');
  const re = new RegExp(`^\\s*${label}\\s*:\\s*(.*)$`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    const same = m[1].replace(/^[\s:]+/, '').trim();
    if (same) return same;
    const next = lines.slice(i + 1).find((l) => l.trim());
    return next ? next.trim() : null;
  }
  return null;
};

const QTY_RE = /^\d+(?:[.,]\d+)?$/;
const PRICE_RE = /^-?\s*[\d\s]*\d,\d{2}\s*€$/;

/**
 * HTML de l'e-mail (Odoo) → lignes ; une ligne par rangée de tableau, cases
 * séparées par une tabulation. Les vrais e-mails relevés par IMAP n'ont
 * souvent qu'un texte « collé » (« Calendrier de l'Avent1.049,00 € ») : le
 * HTML garde la structure (retour de Carine, 03/12). Navigateur seulement.
 */
export function htmlToLines(html) {
  if (!html || typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  doc.querySelectorAll('script, style, head').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith(' '));
  const out = [];
  const textOf = (n) => clean(n.textContent).replace(/\s+/g, ' ').trim();
  const rows = [...doc.querySelectorAll('tr')].filter((tr) => !tr.querySelector('tr'));
  if (rows.length) {
    for (const tr of rows) {
      const cells = [...tr.children].map(textOf).filter(Boolean);
      if (cells.length) out.push(cells.join('\t'));
    }
  }
  doc.querySelectorAll('table').forEach((t) => t.remove());
  doc.querySelectorAll('p, div, li, h1, h2, h3, h4').forEach((n) => n.append('\n'));
  out.push(clean(doc.body ? doc.body.textContent : ''));
  return out.join('\n').split('\n').map((l) => l.replace(/[ ]+/g, ' ').trim()).filter(Boolean).join('\n');
}

function itemsFromLines(lines) {
  const items = [];
  const start = lines.findIndex((l) => /^Produits\b/i.test(l));
  for (let i = Math.max(0, start + 1); i < lines.length; i += 1) {
    const l = lines[i];
    if (/^(Livraison|Montant HT|Sous-total|Taxes|Total)\b/i.test(l)) {
      if (start >= 0) break;
      continue;
    }
    // Rangée de tableau : nom, quantité, prix dans des cases séparées.
    const cells = l.split('\t').map((c) => c.replace(/^\[Product image\]\s*/i, '').trim()).filter(Boolean);
    const qi = cells.findIndex((c) => QTY_RE.test(c));
    const pi = cells.length - 1;
    if (qi > 0 && pi > qi && PRICE_RE.test(cells[pi])) {
      const qty = Number(cells[qi].replace(',', '.'));
      const unit = euros(cells[pi]);
      items.push({ name: cells.slice(0, qi).join(' '), qty, unit, amount: Math.round(qty * unit * 100) / 100 });
      continue;
    }
    // Texte : « nom quantité prix € » sur une ligne.
    const r = /^(?:\[Product image\]\s*)?(.+?)\s+(\d+(?:[.,]\d+)?)\s+(-?\s*[\d\s]*\d,\d{2})\s*€$/.exec(l.replace(/\t/g, ' '));
    if (r) {
      const qty = Number(r[2].replace(',', '.'));
      const unit = euros(r[3]);
      items.push({ name: r[1].trim(), qty, unit, amount: Math.round(qty * unit * 100) / 100 });
    }
  }
  return items;
}

/** « 18,5 » → « 18,50 € » */
export function formatEuros(n) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
}

/** Lit un e-mail « Commande (Ref S…) ». */
export function parseEshopOrder(m) {
  const fromHtml = htmlToLines(m.bodyHtml);
  const fromText = clean(m.bodyText || m.snippet);
  const parsed = readOrder(fromHtml, m);
  const plain = readOrder(fromText, m);
  // On garde, champ par champ, la lecture qui a trouvé quelque chose.
  return {
    ...plain,
    ...Object.fromEntries(Object.entries(parsed).filter(([k, v]) => (Array.isArray(v) ? v.length : v) && k !== 'id')),
    items: parsed.items.length ? parsed.items : plain.items,
    total: parsed.total || plain.total,
  };
}

function readOrder(text, m) {
  const ref = ORDER_RE.exec(String(m.subject || ''))?.[1] || null;
  const customer =
    (/Commande client S\d+\s*-\s*(.+)$/im.exec(text)?.[1] || /^Bonjour (.+?),\s*$/im.exec(text)?.[1] || '').trim() || null;
  const email = (m.to || []).map((t) => /<([^>]+)>/.exec(t)?.[1] || t).find((a) => !/monjardinchocolate/i.test(a)) || null;

  const items = itemsFromLines(text.split('\n').map((l) => l.trim()));
  const mode = field(text, 'Mode de livraison');
  const billing = field(text, 'Adresse de facturation');
  const delivery = field(text, 'Adresse de livraison');
  return {
    id: m.id,
    threadId: m.threadId || m.id,
    ref,
    customer,
    email,
    items,
    total: euros(field(text, 'Total') || '0'),
    shippingCost: euros(field(text, 'Livraison') || '0'),
    shippingMode: mode ? mode.replace(/^Livraison par\s+/i, '').replace(/\s*\((?:[\d\s,]+€|free|gratuit)\)\s*$/i, '').trim() : null,
    billing,
    delivery,
    sameAddress: Boolean(billing && delivery && billing === delivery),
    payment: field(text, 'Mode de paiement'),
    at: m.receivedAt,
  };
}

/**
 * Résumé des commandes eshop présentes dans la boîte de réception.
 * @returns {{orders: object[], ids: string[], orderIds: string[], technicalIds: string[], total: number}}
 */
export function buildEshopDigest(messages = []) {
  const mails = messages.filter(isEshopMail);
  const orders = mails.filter(isEshopOrder).map(parseEshopOrder).sort((a, b) => toMs(b.at) - toMs(a.at));
  const orderIds = orders.map((o) => o.id);
  return {
    orders,
    ids: mails.map((m) => m.id),
    orderIds,
    technicalIds: mails.filter((m) => !isEshopOrder(m)).map((m) => m.id),
    total: Math.round(orders.reduce((s, o) => s + o.total, 0) * 100) / 100,
  };
}

/** « 6 Boîte de 9 chocolats, 2 Bonhommes… » */
export function describeItems(items = []) {
  return items.map((i) => `${Number.isInteger(i.qty) ? i.qty : i.qty.toLocaleString('fr-FR')} × ${i.name}`).join(', ');
}

function toMs(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}
