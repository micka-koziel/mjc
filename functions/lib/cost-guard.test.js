/**
 * Garde-fou coût (incident du 04/12, ~100 € de « Message Delivery Basic ») :
 * aucun déclencheur Firestore ni Pub/Sub dans les fonctions déployées.
 * Chaque écriture déclenchée fait transporter le document entier par Google.
 */
import {describe, it, expect} from "vitest";
import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const exported = fs.readFileSync(path.join(ROOT, "index.js"), "utf8")
    .split("\n").filter((l) => /^exports\./.test(l))
    .map((l) => (l.match(/require\("\.\/([^"]+)"\)/) || [])[1]).filter(Boolean);

describe("garde-fou coût : pas de déclencheur facturé au volume", () => {
  it("aucune fonction exportée n'utilise onDocument* ni onMessagePublished", () => {
    const offenders = [...new Set(exported)].filter((rel) => {
      const src = fs.readFileSync(path.join(ROOT, `${rel}.js`), "utf8");
      return /onDocument(Written|Created|Updated|Deleted)|onMessagePublished/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
