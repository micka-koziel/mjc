/**
 * Relève de la boîte IMAP (toutes les 2 minutes, et à la demande).
 *
 * - 1er passage : efface les données de DÉMONSTRATION (e-mails, tâches,
 *   brouillons, résumés, conversations marqués simulated) puis importe les
 *   N derniers jours (MAILBOX_IMPORT_DAYS, 30 par défaut) de la boîte de
 *   réception et des envoyés ;
 * - ensuite : seulement les nouveaux e-mails (UID > dernier vu), par dossier ;
 * - 150 e-mails au plus par passage (le reste au passage suivant).
 *
 * L'analyse IA de chaque e-mail entrant part toute seule (analyzeEmail se
 * déclenche à l'écriture), comme avec Gmail.
 */
const {toMessageDoc, listFolders, withImap, classifyFolders, MAX_SOURCE_BYTES} = require("./imap-mailbox");

const STATE_DOC = "mailbox_state/imap";
const DEMO_COLLECTIONS = ["message_drafts", "thread_summaries", "assistant_conversations"];

async function deleteWhere(db, query) {
  let n = 0;
  for (;;) {
    const snap = await query.limit(300).get();
    if (snap.empty) return n;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    n += snap.size;
  }
}

/** Efface la démonstration (une seule fois, au premier branchement). */
async function purgeDemo(db) {
  const out = {};
  out.messages = await deleteWhere(db, db.collection("messages").where("simulated", "==", true));
  out.todos = await deleteWhere(db, db.collection("todos").where("simulated", "==", true));
  for (const c of DEMO_COLLECTIONS) out[c] = await deleteWhere(db, db.collection(c));
  return out;
}

/**
 * Consultation d'un sous-dossier de la titulaire depuis la Mailbox (07/12) :
 * importe ses `max` derniers e-mails (sans analyse IA) et renvoie leurs fils.
 * Le dossier doit faire partie de la liste relevée (folder_list).
 */
async function importFolder({db, admin, cfg, path, max = 40, withClient = (fn) => withImap(cfg, fn)}) {
  // eslint-disable-next-line global-require
  const {simpleParser} = require("mailparser");
  const state = (await db.doc(STATE_DOC).get()).data() || {};
  if (!(state.folder_list || []).some((f) => f.path === path)) throw Object.assign(new Error("Dossier inconnu."), {status: 404});
  const threadIds = new Set();
  let imported = 0;
  await withClient(async (client) => {
    const lock = await client.getMailboxLock(path);
    try {
      const uidValidity = String(client.mailbox.uidValidity);
      const all = (await client.search({all: true}, {uid: true})) || [];
      const uids = all.sort((a, b) => b - a).slice(0, max);
      for (const uid of uids) {
        const msg = await client.fetchOne(String(uid), {uid: true, flags: true, internalDate: true, size: true, source: true}, {uid: true});
        if (!msg) continue;
        let parsed;
        if (msg.size > MAX_SOURCE_BYTES) {
          const head = await client.fetchOne(String(uid), {uid: true, headers: true}, {uid: true});
          parsed = await simpleParser(head.headers);
          parsed.text = "(E-mail volumineux : ouvrez-le dans votre messagerie habituelle pour voir les pièces jointes.)";
        } else {
          parsed = await simpleParser(msg.source);
        }
        const {id, doc} = toMessageDoc(parsed, {role: "folder", flags: [...(msg.flags || [])], uid, folder: path, uidValidity, internalDate: msg.internalDate});
        const {receivedAtMs, ...rest} = doc;
        const ref = db.collection("messages").doc(id);
        const existing = await ref.get();
        if (existing.exists) {
          const cur = existing.data() || {};
          threadIds.add(cur.threadId || rest.threadId);
          // Déjà connu ailleurs (réception, envoyés) : on ne touche pas ; s'il est d'ici, on remet sa position.
          const labels = Array.isArray(cur.labels) ? cur.labels : [];
          if (!labels.some((l) => ["INBOX", "SENT", "TRASH", "SPAM"].includes(l))) {
            await ref.set({imap: rest.imap, labels: rest.labels}, {merge: true});
          }
        } else {
          await ref.set({...rest, analysis_pending: false, receivedAt: admin.firestore.Timestamp.fromMillis(receivedAtMs), ingestedAt: admin.firestore.FieldValue.serverTimestamp()});
          threadIds.add(rest.threadId);
          imported += 1;
        }
      }
    } finally {
      lock.release();
    }
  });
  return {threadIds: [...threadIds], imported};
}

async function syncImapMailbox({db, admin, cfg, logger, now = Date.now(), maxPerRun = 150, withClient = (fn) => withImap(cfg, fn)}) {
  // eslint-disable-next-line global-require
  const {simpleParser} = require("mailparser");
  const stateRef = db.doc(STATE_DOC);
  const state = (await stateRef.get()).data() || {};
  const report = {imported: 0, folders: {}, purged: null};

  if (!state.demo_purged) {
    report.purged = await purgeDemo(db);
    await stateRef.set({demo_purged: true, demo_purged_at: admin.firestore.FieldValue.serverTimestamp()}, {merge: true});
  }

  await withClient(async (client) => {
    const {folders, list, delimiter} = await listFolders(client);
    const plan = [["inbox", folders.inbox], ["sent", folders.sent]].filter(([, p]) => p);
    const cursors = {...(state.folders || {})};
    for (const [role, path] of plan) {
      if (report.imported >= maxPerRun) break;
      const lock = await client.getMailboxLock(path);
      try {
        const uidValidity = String(client.mailbox.uidValidity);
        const cur = cursors[path] && cursors[path].uidValidity === uidValidity ? cursors[path] : null;
        const uids = cur ?
          await client.search({uid: `${Number(cur.lastUid) + 1}:*`}, {uid: true}) :
          await client.search({since: new Date(now - cfg.importDays * 86400000)}, {uid: true});
        const todo = (uids || []).filter((u) => !cur || u > Number(cur.lastUid)).sort((a, b) => a - b)
            .slice(0, maxPerRun - report.imported);
        let lastUid = cur ? Number(cur.lastUid) : 0;
        for (const uid of todo) {
          const msg = await client.fetchOne(String(uid), {uid: true, flags: true, internalDate: true, size: true, source: true}, {uid: true});
          if (!msg) continue;
          let parsed;
          if (msg.size > MAX_SOURCE_BYTES) {
            const head = await client.fetchOne(String(uid), {uid: true, headers: true}, {uid: true});
            parsed = await simpleParser(head.headers);
            parsed.text = "(E-mail volumineux : ouvrez-le dans votre messagerie habituelle pour voir les pièces jointes.)";
          } else {
            parsed = await simpleParser(msg.source);
          }
          const {id, doc} = toMessageDoc(parsed, {role, flags: [...(msg.flags || [])], uid, folder: path, uidValidity, internalDate: msg.internalDate});
          const {receivedAtMs, ...rest} = doc;
          const ref = db.collection("messages").doc(id);
          const existing = await ref.get();
          if (existing.exists) {
            // Déjà connu (ex. envoyé depuis l'application) : on complète la position IMAP.
            await ref.set({imap: rest.imap, message_id_header: rest.message_id_header}, {merge: true});
          } else {
            // analysis_pending : la relève le confie à Alice (analyzePending), sans déclencheur.
            await ref.set({...rest, analysis_pending: true, receivedAt: admin.firestore.Timestamp.fromMillis(receivedAtMs), ingestedAt: admin.firestore.FieldValue.serverTimestamp()});
            report.imported += 1;
          }
          lastUid = Math.max(lastUid, uid);
        }
        if (!cur && !todo.length) {
          // Rien à importer : on part du dernier UID existant.
          lastUid = Math.max(0, Number(client.mailbox.uidNext || 1) - 1);
        }
        cursors[path] = {uidValidity, lastUid};
        report.folders[path] = todo.length;
      } finally {
        lock.release();
      }
    }
    await stateRef.set({
      folders: cursors,
      resolved_folders: folders,
      // Dossiers de classement de Carine, pour « Classer » dans l'application.
      folder_list: classifyFolders(list, delimiter),
      last_sync_at: admin.firestore.FieldValue.serverTimestamp(),
      last_error: null,
    }, {merge: true});
  });
  if (logger) logger.info("syncImapMailbox", report);
  return report;
}

module.exports = {syncImapMailbox, purgeDemo, STATE_DOC, importFolder};
