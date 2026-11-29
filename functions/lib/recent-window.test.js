import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {recentWindowMessages} = require("./recent-window");

describe("recentWindowMessages", () => {
  it("garde la boîte de réception, hors triés et hors Sellsy", () => {
    const r = recentWindowMessages([
      {id: "a", labels: ["INBOX"], subject: "Commande"},
      {id: "b", labels: ["INBOX"], subject: "[Notification Sellsy] DEV-1"},
      {id: "c", labels: ["INBOX"], triaged_at: 1},
      {id: "d", labels: ["TRASH"], subject: "x"},
      {id: "e", labels: ["INBOX"], subject: "y"},
    ], {max: 1});
    expect(r.map((m) => m.id)).toEqual(["a"]);
    expect(r.excludedSales).toBe(1);
    expect(r.excludedTriaged).toBe(1);
  });
});
