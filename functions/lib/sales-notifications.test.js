import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {isSellsyNotification, isOverdueNotice, sellsySummaryLine} = require("./sales-notifications");

const samples = [
  {subject: "[Notification Sellsy] OPP-1 pour le client Systra", from: "Sellsy <no-reply@sellsy.com>", bodyText: "Laura Passa a passé l'opportunité de Ouverte à En retard"},
  {subject: "[Notification Sellsy] DEV-1 pour le client AXA", bodyText: "Laura Passa a créé le devis\nDevis : DEV-1"},
  {subject: "Re: devis", from: "Client <c@x.fr>", bodyText: "En retard ? a passé l'opportunité de Ouverte à En retard"},
  {subject: "Bonjour", from: "x@sellsy.com"},
  {},
];

describe("notifications Sellsy (fonctions)", () => {
  it("détecte et isole « En retard »", () => {
    expect(samples.map(isSellsyNotification)).toEqual([true, true, false, true, false]);
    expect(samples.map(isOverdueNotice)).toEqual([true, false, false, false, false]);
  });
  it("résumé sans IA", () => {
    expect(sellsySummaryLine(samples[1])).toBe("Sellsy : Laura Passa a créé le devis (DEV-1 pour le client AXA)");
  });
  it("parité avec l'écran", async () => {
    const front = await import("../../src/features/sales-digest/lib/sellsy.js");
    for (const m of samples) {
      expect(front.isSellsyNotification(m)).toBe(isSellsyNotification(m));
      expect(front.isOverdueNotice(m)).toBe(isOverdueNotice(m));
    }
  });
});

describe("analyzeEmail : notifications Sellsy sans IA", () => {
  it("décide « discard » pour En retard, « sales » pour les autres", () => {
    const {analysisDecision} = require("../analyze/analyzeEmail");
    expect(analysisDecision({...samples[0], labels: ["INBOX"]})).toBe("discard");
    expect(analysisDecision({...samples[0], labels: ["TRASH"]})).toBe("skip:discarded");
    expect(analysisDecision({...samples[1], labels: ["INBOX"]})).toBe("sales");
    expect(analysisDecision({...samples[2], labels: ["INBOX"]})).toBe("analyze");
  });
});

describe("commandes eshop (fonctions)", () => {
  const {isEshopMail, isEshopOrder, isDigestedMail, eshopSummaryLine, ESHOP_LABEL} = require("./sales-notifications");
  const shop = [
    {subject: "Mon jardin chocolaté Commande (Ref S00799)"},
    {subject: "Mon jardin chocolaté Facture (Réf INV/2026/00346)"},
    {subject: "Vous avez été assigné à Facture brouillon (S00799)"},
    {subject: "Vous avez été assigné à S00799"},
    {subject: "Commande tambours"},
  ];
  it("détecte la commande et les 3 e-mails techniques", () => {
    expect(shop.map(isEshopMail)).toEqual([true, true, true, true, false]);
    expect(shop.map(isEshopOrder)).toEqual([true, false, false, false, false]);
    expect(isDigestedMail(samples[1])).toBe(true);
    expect(eshopSummaryLine(shop[0])).toBe("Eshop : nouvelle commande S00799");
  });
  it("parité avec l'écran", async () => {
    const front = await import("../../src/features/sales-digest/lib/eshop.js");
    expect(front.ESHOP_LABEL).toBe(ESHOP_LABEL);
    for (const m of shop) {
      expect(front.isEshopMail(m)).toBe(isEshopMail(m));
      expect(front.isEshopOrder(m)).toBe(isEshopOrder(m));
    }
  });
  it("analyzeEmail : pas d'IA pour l'eshop", () => {
    const {analysisDecision} = require("../analyze/analyzeEmail");
    expect(analysisDecision({...shop[0], labels: ["INBOX"]})).toBe("digest");
  });
});

describe("analyzeEmail : jamais de boucle sur les échecs (incident 03/12)", () => {
  it("s'arrête après 3 essais pour la même version", () => {
    const {analysisDecision, MODEL_VERSION, MAX_ATTEMPTS} = require("../analyze/analyzeEmail");
    const m = (attempts) => ({subject: "Devis", labels: ["INBOX"], analysis: {status: "failed", modelVersion: MODEL_VERSION, attempts}});
    expect(analysisDecision(m(1))).toBe("analyze");
    expect(analysisDecision(m(MAX_ATTEMPTS))).toBe("skip:failed");
    expect(analysisDecision(m(undefined))).toBe("analyze");
  });
});

describe("analyzeEmail : plafond quotidien", () => {
  it("un e-mail mis en attente par le plafond n'est pas relancé en boucle", () => {
    const {analysisDecision, MODEL_VERSION} = require("../analyze/analyzeEmail");
    expect(analysisDecision({subject: "x", labels: ["INBOX"], analysis: {status: "quota", modelVersion: MODEL_VERSION}})).toBe("skip:done");
  });
});

describe("alertes Sellsy de Carine (incident du 07/12)", () => {
  const {isSellsyAlert, readSellsyAlert, sellsyAlertLine} = require("./sales-notifications");
  const {analysisDecision} = require("../analyze/analyzeEmail");
  const alert = {
    from: "Alerte Sellsy <no-reply@sellsy.com>",
    subject: "Nouvelle alerte Sellsy - Livraison EKLO -  BDL-2612-01132 - Remise pour toute commande de plus de 700€HT<br />Livraison par coursier vélo offerte",
    bodyText: "Nouvelle alerte Sellsy\nVoici votre alerte pour l’événement du 08/12/2026\nJ-1 : confirmer livraison et vérif infos facturation\nObjet lié : BDL-2612-01132 - Remise pour toute commande de plus de 700€HT",
    labels: ["INBOX", "UNREAD"],
  };

  it("n'est pas une notification d'équipe : jamais supprimée avec elles", () => {
    expect(isSellsyAlert(alert)).toBe(true);
    expect(isSellsyNotification(alert)).toBe(false);
    expect(isOverdueNotice(alert)).toBe(false);
  });

  it("est lue sans IA : date, action, sujet", () => {
    expect(readSellsyAlert(alert)).toEqual({date: "08/12/2026", action: "J-1 : confirmer livraison et vérif infos facturation", topic: "Livraison EKLO"});
    expect(sellsyAlertLine(alert)).toBe("Alerte Sellsy du 08/12/2026 (Livraison EKLO) : J-1 : confirmer livraison et vérif infos facturation");
    expect(analysisDecision(alert)).toBe("alert");
  });

  it("les notifications d'équipe restent reconnues", () => {
    expect(isSellsyNotification({from: "no-reply@sellsy.com", subject: "[Notification Sellsy] Devis D-1"})).toBe(true);
  });
});
