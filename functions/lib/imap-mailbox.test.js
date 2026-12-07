import {describe, it, expect} from "vitest";
import {createRequire} from "module";
const require = createRequire(import.meta.url);
const {docIdFor, threadIdFor, labelsFor, resolveFolders, toMessageDoc, targetFolder, readableText} = require("./imap-mailbox");
const {mailboxProvider, isReadOnlyMailbox, mailboxSecrets, imapConfig} = require("./mailbox-provider");
const {emailsIn} = require("./mail-transport");
const {simpleParser} = require("mailparser");

describe("prise de messagerie", () => {
  it("lit MAILBOX_PROVIDER et la lecture seule", () => {
    expect(mailboxProvider({MAILBOX_PROVIDER: "simulated"})).toBe("simulated");
    expect(mailboxProvider({MAILBOX_PROVIDER: "OVH"})).toBe("imap");
    expect(mailboxProvider({})).toBe("gmail");
    expect(isReadOnlyMailbox({MAILBOX_PROVIDER: "imap", MAILBOX_READ_ONLY: "true"})).toBe(true);
    expect(isReadOnlyMailbox({MAILBOX_PROVIDER: "simulated", MAILBOX_READ_ONLY: "true"})).toBe(false);
    expect(mailboxSecrets()).toContain("OVH_MAIL_PASSWORD");
    const c = imapConfig({MAILBOX_ADDRESS: "Carine@MJC.fr", IMAP_HOST: "ssl0.ovh.net"});
    expect(c).toMatchObject({address: "carine@mjc.fr", user: "carine@mjc.fr", imap: {host: "ssl0.ovh.net", port: 993}, smtp: {host: "ssl0.ovh.net", port: 465}, importDays: 30});
  });
});

describe("connecteur IMAP (fonctions pures)", () => {
  it("identifiants stables et fil commun", () => {
    expect(docIdFor("<a@b>")).toBe(docIdFor(" <a@b> "));
    const root = threadIdFor({messageId: "<root@x>"});
    expect(threadIdFor({messageId: "<r2@x>", inReplyTo: "<root@x>"})).toBe(root);
    expect(threadIdFor({messageId: "<r3@x>", inReplyTo: "<r2@x>", references: ["<root@x>", "<r2@x>"]})).toBe(root);
  });
  it("libellés façon Gmail", () => {
    expect(labelsFor("inbox", [])).toEqual(["INBOX", "UNREAD"]);
    expect(labelsFor("inbox", ["\\Seen"])).toEqual(["INBOX"]);
    expect(labelsFor("sent", [])).toEqual(["SENT"]);
  });
  it("repère les dossiers OVH (special-use ou noms français, préfixe INBOX)", () => {
    const list = [
      {path: "INBOX", delimiter: "."},
      {path: "INBOX.Sent", delimiter: ".", specialUse: "\\Sent"},
      {path: "INBOX.Corbeille", delimiter: "."},
      {path: "INBOX.Junk", delimiter: ".", specialUse: "\\Junk"},
      {path: "INBOX.08 Vente", delimiter: "."},
      {path: "INBOX.08 Vente.eshop", delimiter: "."},
    ];
    const f = resolveFolders(list, ".");
    expect(f).toMatchObject({inbox: "INBOX", sent: "INBOX.Sent", trash: "INBOX.Corbeille", junk: "INBOX.Junk", eshop: "INBOX.08 Vente.eshop"});
    expect(f.archive).toBeUndefined();
    expect(targetFolder("file_eshop", f)).toBe("INBOX.08 Vente.eshop");
    expect(targetFolder("mark_read", f)).toBeNull();
  });
  it("transforme un vrai e-mail en document Firestore", async () => {
    const raw = [
      "From: Annie Do <annie@cse.fr>",
      "To: Carine <carine@monjardinchocolate.com>",
      "Cc: x@y.fr",
      "Subject: =?UTF-8?Q?Coffrets_de_No=C3=ABl?=",
      "Message-ID: <m2@cse.fr>",
      "In-Reply-To: <m1@cse.fr>",
      "References: <m1@cse.fr>",
      "List-Unsubscribe: <mailto:u@x>",
      "Date: Tue, 01 Dec 2026 10:00:00 +0100",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Bonjour Carine,\r\nPouvez-vous confirmer 95 coffrets ?",
    ].join("\r\n");
    const parsed = await simpleParser(raw);
    const {id, doc} = toMessageDoc(parsed, {role: "inbox", flags: [], uid: 42, folder: "INBOX", uidValidity: 7});
    expect(id).toBe(docIdFor("<m2@cse.fr>"));
    expect(doc).toMatchObject({
      from: "Annie Do <annie@cse.fr>",
      to: ["Carine <carine@monjardinchocolate.com>"],
      cc: ["x@y.fr"],
      subject: "Coffrets de Noël",
      labels: ["INBOX", "UNREAD"],
      direction: "inbound",
      has_list_unsubscribe: true,
      threadId: threadIdFor({messageId: "<m1@cse.fr>"}),
      message_id_header: "<m2@cse.fr>",
      references_header: "<m1@cse.fr>",
      imap: {folder: "INBOX", uid: 42, uidValidity: "7"},
    });
    expect(doc.bodyText).toContain("95 coffrets");
    expect(doc.receivedAtMs).toBe(Date.parse("2026-12-01T09:00:00Z"));
  });
  it("relève les adresses d'envoi (À, Cc, Cci)", () => {
    expect(emailsIn("A <a@b.fr>, c@d.fr", "e@f.fr", undefined)).toEqual(["a@b.fr", "c@d.fr", "e@f.fr"]);
  });
});

describe("texte lisible des e-mails tout HTML", () => {
  it("sépare les cases du tableau Sellsy", () => {
    const html = "<table><tr><td><b>Nouvel évènement: Contact</b></td></tr><tr><td><b>Laura Passa</b> a créé le contact</td></tr><tr><td>Contact : <b>Karine Noel</b></td></tr><tr><td><a href='https://x'>Voir le contact</a></td></tr></table>";
    const t = readableText("Nouvel évènement: ContactLaura Passa a créé le contactContact : Karine NoelVoir le contact", html);
    expect(t.split("\n").filter(Boolean)).toEqual(["Nouvel évènement: Contact", "Laura Passa a créé le contact", "Contact : Karine Noel", "Voir le contact"]);
  });
  it("garde un vrai texte", () => {
    expect(readableText("a\nb\nc\nd", "<p>x</p>")).toBe("a\nb\nc\nd");
  });
});

describe("dossiers de classement de Carine", () => {
  const {classifyFolders, moveLabels} = require("./imap-mailbox");
  const list = [
    {path: "INBOX", delimiter: "/"},
    {path: "INBOX/Sent", delimiter: "/", specialUse: "\\Sent"},
    {path: "INBOX/Trash", delimiter: "/", specialUse: "\\Trash"},
    {path: "INBOX/Vente", delimiter: "/"},
    {path: "INBOX/Vente/eShop", delimiter: "/"},
    {path: "INBOX/Fournisseurs", delimiter: "/"},
    {path: "INBOX/Fournisseurs/Boxs", delimiter: "/"},
  ];
  it("liste l'arborescence, sans les dossiers système", () => {
    expect(classifyFolders(list, "/")).toEqual([
      {path: "INBOX/Fournisseurs", label: "Fournisseurs", depth: 0},
      {path: "INBOX/Fournisseurs/Boxs", label: "Fournisseurs › Boxs", depth: 1},
      {path: "INBOX/Vente", label: "Vente", depth: 0},
      {path: "INBOX/Vente/eShop", label: "Vente › eShop", depth: 1},
    ]);
  });
  it("trouve « Vente › eShop » pour les commandes", () => {
    expect(resolveFolders(list, "/").eshop).toBe("INBOX/Vente/eShop");
  });
  it("classer = hors boîte de réception, lu", () => {
    expect(moveLabels(["INBOX", "UNREAD", "folder:old"], "INBOX/Vente")).toEqual(["folder:INBOX/Vente"]);
  });
});

describe("retours de Carine du 07/12", () => {
  it("eShop : préfère SON dossier « 08 Ventes/eshop » à l'ancien dossier créé par l'application", () => {
    const list = [
      {path: "INBOX", delimiter: "/"},
      {path: "INBOX/08 Vente", delimiter: "/"},
      {path: "INBOX/08 Vente/eshop", delimiter: "/"},
      {path: "INBOX/08 Ventes", delimiter: "/"},
      {path: "INBOX/08 Ventes/eshop", delimiter: "/"},
    ];
    expect(resolveFolders(list, "/").eshop).toBe("INBOX/08 Ventes/eshop");
  });

  it("un e-mail lu dans un sous-dossier porte le libellé de ce dossier", () => {
    expect(labelsFor("folder", [], "INBOX/02 RH")).toEqual(["folder:INBOX/02 RH"]);
  });
});
