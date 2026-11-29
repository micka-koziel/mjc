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
