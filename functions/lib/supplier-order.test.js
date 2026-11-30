import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {requestSchema, pickExamples, buildOrderUser} = require("./supplier-order");

describe("commande fournisseur", () => {
  it("valide la demande", () => {
    expect(requestSchema.safeParse({action: "draft", supplier: {name: "Vit-repro", email: "Info@Vit-Repro.fr"}, request: "200 livrets"}).data.supplier.email).toBe("info@vit-repro.fr");
    expect(requestSchema.safeParse({action: "draft", supplier: {name: "X", email: "pas-une-adresse"}}).success).toBe(false);
    expect(requestSchema.safeParse({action: "delete", supplier: {name: "X", email: "a@b.fr"}}).success).toBe(false);
  });
  it("prend les 3 dernières commandes envoyées à ce fournisseur", () => {
    const m = (id, to, labels, t) => ({id, to, labels, receivedAt: t, subject: id, bodyText: id});
    const list = [
      m("a", ["info@vit-repro.fr"], ["SENT"], 1), m("b", ["Info@vit-repro.fr"], ["SENT"], 4), m("c", ["info@vit-repro.fr"], ["INBOX"], 5),
      m("d", ["autre@x.fr"], ["SENT"], 6), m("e", ["'info@vit-repro.fr' <info@vit-repro.fr>"], ["SENT"], 3), m("f", ["info@vit-repro.fr"], ["SENT"], 2),
    ];
    expect(pickExamples(list, "info@vit-repro.fr").map((x) => x.id)).toEqual(["f", "e", "b"]);
  });
  it("le message à l'IA contient la demande et les exemples", () => {
    const u = buildOrderUser({supplier: {name: "Vit-repro", email: "info@vit-repro.fr"}, request: "200 livrets", examples: [{subject: "Impression 155 livrets", bodyText: "Hello"}]});
    expect(u).toContain("Impression 155 livrets");
    expect(u).toContain("200 livrets");
  });
  it("plusieurs adresses, interlocuteurs et consigne du fournisseur", () => {
    const sup = requestSchema.parse({action: "draft", supplier: {name: "STN", email: "a@stn.fr", to: ["b@stn.fr"], cc: ["achats@mjc.fr"], contact: "Anna", note: "Remise à partir de 1 000 m."}}).supplier;
    expect(sup.to).toEqual(["b@stn.fr"]);
    const list = [{id: "x", to: ["'B' <b@stn.fr>"], labels: ["SENT"], receivedAt: 1}];
    expect(pickExamples(list, [sup.email, ...sup.to]).map((m) => m.id)).toEqual(["x"]);
    const u = buildOrderUser({supplier: sup, request: "500 m de beige", examples: []});
    expect(u).toContain("Interlocuteur(s) à saluer : Anna");
    expect(u).toContain("Remise à partir de 1 000 m.");
  });
});
