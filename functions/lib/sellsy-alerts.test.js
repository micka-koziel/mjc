import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {restoreSellsyAlertsOnce, FLAG} = require("./sellsy-alerts");

function fakeDb(docs) {
  const state = {};
  const writes = {};
  const ref = (id) => ({id, set: async (p) => { writes[id] = {...(writes[id] || {}), ...p}; }});
  return {
    state, writes,
    doc: () => ({get: async () => ({data: () => state}), set: async (p) => Object.assign(state, p)}),
    collection: () => ({orderBy: () => ({limit: () => ({get: async () => ({docs: docs.map((d) => ({id: d.id, ref: ref(d.id), data: () => d}))})})})}),
  };
}
const admin = {firestore: {FieldValue: {delete: () => "DELETE"}}};

describe("rattrapage des alertes Sellsy (une seule fois)", () => {
  it("remet en boîte de réception les seules alertes à la corbeille", async () => {
    const db = fakeDb([
      {id: "a", subject: "Nouvelle alerte Sellsy - Livraison EKLO", labels: ["TRASH"], imap: {folder: "Trash", uid: 4}},
      {id: "b", subject: "Nouvelle alerte Sellsy - Facture X", labels: ["INBOX"], imap: {folder: "INBOX", uid: 5}},
      {id: "c", subject: "[Notification Sellsy] Devis", labels: ["TRASH"], imap: {folder: "Trash", uid: 6}},
    ]);
    const moved = [];
    const applyAction = async (cfg, m, action, opts) => {
      moved.push([m.subject, action, opts.folder]);
      return {imap: {folder: "INBOX", uid: 99}};
    };
    const r = await restoreSellsyAlertsOnce({db, admin, cfg: {}, applyAction});
    expect(r).toEqual({restored: 1, relabelled: 2, failed: 0});
    expect(moved).toEqual([["Nouvelle alerte Sellsy - Livraison EKLO", "move", "INBOX"]]);
    expect(db.writes.a.labels).toEqual(["INBOX", "UNREAD"]);
    expect(db.writes.c).toBeUndefined();
    expect(db.state[FLAG]).toBe(true);
    expect(await restoreSellsyAlertsOnce({db, admin, cfg: {}, applyAction})).toBeNull();
  });

  it("ne fait rien en lecture seule", async () => {
    const db = fakeDb([{id: "a", subject: "Nouvelle alerte Sellsy", labels: ["TRASH"], imap: {}}]);
    expect(await restoreSellsyAlertsOnce({db, admin, cfg: {}, readOnly: true})).toBeNull();
  });
});
