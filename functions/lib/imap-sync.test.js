import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {syncImapMailbox} = require("./imap-sync");

/* Firestore en mémoire, juste ce que la relève utilise. */
function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed));
  const docRef = (path) => ({
    path,
    async get() {
      return {exists: store.has(path), data: () => store.get(path), id: path.split("/").pop()};
    },
    async set(v, opts) {
      store.set(path, opts && opts.merge ? {...(store.get(path) || {}), ...v} : v);
    },
    delete() {
      store.delete(path);
    },
  });
  const query = (col, filters = []) => ({
    where: (f, op, v) => query(col, [...filters, [f, v]]),
    limit: () => query(col, filters),
    async get() {
      const docs = [...store.entries()]
          .filter(([k, v]) => k.startsWith(`${col}/`) && k.split("/").length === 2 && filters.every(([f, val]) => v[f] === val))
          .map(([k]) => ({ref: docRef(k), id: k.split("/")[1]}));
      return {empty: docs.length === 0, size: docs.length, docs};
    },
  });
  return {
    store,
    doc: docRef,
    collection: (col) => ({...query(col), doc: (id) => docRef(`${col}/${id}`)}),
    batch: () => {
      const ops = [];
      return {delete: (ref) => ops.push(ref), async commit() {
        ops.forEach((r) => r.delete());
      }};
    },
  };
}
const admin = {firestore: {FieldValue: {serverTimestamp: () => "TS"}, Timestamp: {fromMillis: (ms) => ({ms})}}};

const mail = (id, subject, extra = "") => Buffer.from(
    `From: Client <c@x.fr>\r\nTo: carine@mjc.fr\r\nSubject: ${subject}\r\nMessage-ID: <${id}@x.fr>\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\n${extra}\r\nTexte ${id}`);

/* Boîte IMAP en mémoire : INBOX (uid 5, 6) et Sent (uid 3). */
function fakeClient(boxes) {
  let current = null;
  return {
    mailbox: null,
    async list() {
      return [{path: "INBOX", delimiter: "."}, {path: "INBOX.Sent", delimiter: ".", specialUse: "\\Sent"}];
    },
    async getMailboxLock(path) {
      current = boxes[path];
      this.mailbox = {uidValidity: current.uidValidity, uidNext: Math.max(0, ...Object.keys(current.msgs).map(Number)) + 1};
      return {release() {}};
    },
    async search(q) {
      const uids = Object.keys(current.msgs).map(Number);
      if (q.uid) {
        const from = Number(q.uid.split(":")[0]);
        return uids.filter((u) => u >= from);
      }
      return uids;
    },
    async fetchOne(uid) {
      const m = current.msgs[uid];
      return {uid: Number(uid), flags: new Set(m.flags || []), internalDate: new Date(0), size: m.source.length, source: m.source};
    },
  };
}

describe("relève IMAP", () => {
  it("efface la démo, importe, puis ne reprend que les nouveaux", async () => {
    const db = fakeDb({
      "messages/demo1": {simulated: true},
      "todos/t1": {simulated: true},
      "todos/t2": {text: "vraie tâche"},
      "assistant_conversations/c1": {},
    });
    const boxes = {
      "INBOX": {uidValidity: 9, msgs: {5: {source: mail("a", "Commande"), flags: ["\\Seen"]}, 6: {source: mail("b", "Question")}}},
      "INBOX.Sent": {uidValidity: 4, msgs: {3: {source: mail("c", "Re: Commande", "In-Reply-To: <a@x.fr>\r\nReferences: <a@x.fr>\r\n")}}},
    };
    const run = () => syncImapMailbox({db, admin, cfg: {importDays: 30}, withClient: (fn) => fn(fakeClient(boxes))});

    const r1 = await run();
    expect(r1.imported).toBe(3);
    expect(db.store.has("messages/demo1")).toBe(false);
    expect(db.store.has("todos/t1")).toBe(false);
    expect(db.store.has("todos/t2")).toBe(true);
    expect(db.store.has("assistant_conversations/c1")).toBe(false);
    const msgs = [...db.store.entries()].filter(([k]) => k.startsWith("messages/")).map(([, v]) => v);
    const a = msgs.find((m) => m.subject === "Commande");
    const c = msgs.find((m) => m.subject === "Re: Commande");
    expect(a.labels).toEqual(["INBOX"]);
    expect(msgs.find((m) => m.subject === "Question").labels).toEqual(["INBOX", "UNREAD"]);
    expect(c.labels).toEqual(["SENT"]);
    expect(c.threadId).toBe(a.threadId);
    expect(db.store.get("mailbox_state/imap").folders).toEqual({"INBOX": {uidValidity: "9", lastUid: 6}, "INBOX.Sent": {uidValidity: "4", lastUid: 3}});

    expect((await run()).imported).toBe(0);
    boxes.INBOX.msgs[7] = {source: mail("d", "Nouveau")};
    const r3 = await run();
    expect(r3.imported).toBe(1);
    expect(r3.purged).toBeNull();
  });

  it("limite le nombre d'e-mails par passage", async () => {
    const db = fakeDb();
    const msgs = {};
    for (let u = 1; u <= 5; u += 1) msgs[u] = {source: mail(`m${u}`, `S${u}`)};
    const boxes = {"INBOX": {uidValidity: 1, msgs}, "INBOX.Sent": {uidValidity: 1, msgs: {}}};
    const run = () => syncImapMailbox({db, admin, cfg: {importDays: 30}, maxPerRun: 2, withClient: (fn) => fn(fakeClient(boxes))});
    expect((await run()).imported).toBe(2);
    expect((await run()).imported).toBe(2);
    expect((await run()).imported).toBe(1);
    expect((await run()).imported).toBe(0);
  });
});
