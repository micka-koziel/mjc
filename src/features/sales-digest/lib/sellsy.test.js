import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { isSellsyNotification, isSellsyAlert, isOverdueNotice, parseSellsy, buildSalesDigest, describeCounts } from './sellsy';

const mk = (id, subject, bodyText, receivedAt = 1) => ({ id, threadId: id, subject, bodyText, receivedAt });

describe('détection', () => {
  it('reconnaît une notification Sellsy et une opportunité en retard', () => {
    const late = mk('a', '[Notification Sellsy] OPP-1 pour le client Systra', "Nouvel évènement: Opportunité\nLaura Passa a passé l'opportunité de Ouverte à En retard\nClient : Systra");
    expect(isSellsyNotification(late)).toBe(true);
    expect(isOverdueNotice(late)).toBe(true);
    expect(isSellsyNotification({ subject: 'Bonjour', from: 'x@y.fr' })).toBe(false);
  });
});

describe('parseSellsy', () => {
  it('devis créé', () => {
    const n = parseSellsy(mk('d', '[Notification Sellsy] DEV-1 pour le client AXA', 'Nouvel évènement: Devis\nLaura Passa a créé le devis\nDevis : DEV-1\nClient : AXA'));
    expect(n).toMatchObject({ event: 'devis', actor: 'Laura Passa', ref: 'DEV-1', client: 'AXA' });
  });
  it('commentaire qui demande quelque chose à Carine, avec e-mail cité ignoré', () => {
    const n = parseSellsy(mk('c', '[Notification Sellsy] INSTI 7', "Nouvel évènement: Société\nLaura Passa a ajouté le commentaire :\nBonsoir Charlotte,\nUn grand merci pour votre confiance !\nMa collègue Carine, en copie de ce message, vous enverra les éléments de facturation.\nDe : Charlotte <c@x.fr>\nCarine est super\nSociété : INSTI 7"));
    expect(n).toMatchObject({ event: 'commentaire', kind: 'message', win: true, client: 'INSTI 7' });
    expect(n.forYou).toBe('… vous enverra les éléments de facturation.');
  });
  it('relance et note interne', () => {
    expect(parseSellsy(mk('r', '[Notification Sellsy] EDF', "Laura Passa a ajouté le commentaire :\nBonjour,\nJe me permets un petit message pour vérifier.\nSociété : EDF")).kind).toBe('relance');
    expect(parseSellsy(mk('n', '[Notification Sellsy] ADAGIO', 'Marion Bettinger a ajouté le commentaire :\nCt : un peu fuyante, je la laisse revenir\nSociété : ADAGIO')).kind).toBe('note');
  });
  it('ouverture de document par un client (Carine retirée)', () => {
    const n = parseSellsy(mk('o', '[Notification Sellsy] Devis Mon jardin chocolaté n° DEV-2610-01734', "Nouvel évènement: Email\nCarine DHERS, tiphaine.touzet@magnard.fr a ouvert l'email.\nSujet email : Devis Mon jardin chocolaté n° DEV-2610-01734"));
    expect(n).toMatchObject({ event: 'ouverture', openers: ['tiphaine.touzet@magnard.fr'], doc: 'Devis DEV-2610-01734' });
  });
});

describe('buildSalesDigest sur les vrais e-mails de Carine', () => {
  const data = JSON.parse(fs.readFileSync('config/clients/mjc/demo-mailbox.json', 'utf8'));
  const real = data.messages.filter((m) => m.id.startsWith('r-sellsy')).map((m) => ({ ...m, receivedAt: -m.minutesAgo }));
  const d = buildSalesDigest(real);
  it('compte toutes les notifications et isole la seule « En retard »', () => {
    expect(d.ids).toHaveLength(real.length);
    expect(d.overdueIds).toHaveLength(1);
  });
  it('résume Laura et Marion', () => {
    expect(d.people.map((p) => p.name)).toEqual(['Laura Passa', 'Marion Bettinger']);
    const laura = d.people[0];
    expect(laura.counts.devis).toBe(6);
    expect(laura.counts.opportunite).toBe(3);
    expect(describeCounts(laura.counts)).toMatch(/^6 devis, 3 opportunités/);
    expect(laura.items.devis).toHaveLength(6);
    expect(laura.items.devis.map((i) => i.label)).toContain('AXA');
    expect(laura.items.contact.map((i) => i.label)).toContain('Karine Noel');
    expect(laura.items.etape[0].label).toBe('ASSOCIATION DU JEU DE PAUME (Devis envoyés → Prospects chauds)');
    expect(laura.items.relance.every((i) => i.threadId)).toBe(true);
  });
  it('trouve ce que l’équipe attend de Carine et les commandes gagnées', () => {
    expect(d.forYou.map((f) => f.client).sort()).toEqual(['INSTI 7', 'ITS GROUP', 'VILLA M']);
    expect(d.wins.map((w) => w.client)).toEqual(expect.arrayContaining(['VILLA M', 'INSTI 7', 'ITS GROUP']));
  });
  it('liste les documents ouverts par les clients', () => {
    expect(d.opens.find((o) => o.doc === 'Devis DEV-2610-01734')).toMatchObject({ who: 'tiphaine.touzet@magnard.fr', times: 2 });
  });
});

describe('vraies notifications relevées par IMAP (texte collé)', () => {
  const contact = mk('x1', '[Notification Sellsy] Clément REUNGOAT-VIDARD',
    "Nouvel évènement: ContactLaura Passa a créé le contactContact : Clément REUNGOAT-VIDARDVoir le contactParamétrer les emails de notificationEnvoyé pour Mon jardin chocolaté\n{#nopa#}\nSELLSY");
  const comment = mk('x2', '[Notification Sellsy] GROUPE VYV',
    "Nouvel évènement: SociétéLaura Passa a ajouté le commentaire : Bonjour, Merci à tous. Dans l’équipe, je vais passer la main à ma collègue Carine, en copie de ce message qui vous tiendra au courant des préparatifs. Bonne journée ! Laura Tél : 06   De : NOEL Karine &lt;karine.noel@groupe-vyv.fr&gt;; Envoyé : mercredi 2 décembre 2026 15:05À : Laura Objet : RE: Devis Bonjour Laura, Je te confirme l’acceptation de ce devis. Carine bravo. Je reste à ta disposition. Société : GROUPE VYVVoir la sociétéParamétrer les emails de notificationEnvoyé pour Mon jardin chocolaté");
  const devis = mk('x3', '[Notification Sellsy] DEV-1 pour le client AXA', 'Nouvel évènement: DevisMarion Bettinger a créé le devisDevis : DEV-1Client : AXAVoir le devis');
  it('lit l’auteur, le contact, le client', () => {
    expect(parseSellsy(contact)).toMatchObject({ event: 'contact', actor: 'Laura Passa', ref: 'Clément REUNGOAT-VIDARD' });
    expect(parseSellsy(devis)).toMatchObject({ event: 'devis', actor: 'Marion Bettinger', ref: 'DEV-1', client: 'AXA' });
  });
  it('commentaire : client, demande à Carine, e-mail cité écarté, commande gagnée', () => {
    const n = parseSellsy(comment);
    expect(n).toMatchObject({ event: 'commentaire', actor: 'Laura Passa', client: 'GROUPE VYV' });
    expect(n.forYou).toMatch(/^Dans l'équipe, je vais passer la main à ma collègue Carine/);
    expect(n.comment).not.toMatch(/bravo/);
  });
});

describe('alertes Sellsy de Carine (incident du 07/12)', () => {
  it('ne font pas partie du Point équipe, donc jamais supprimées avec lui', () => {
    const alert = { id: 'a1', from: 'Alerte Sellsy <no-reply@sellsy.com>', subject: 'Nouvelle alerte Sellsy - Livraison EKLO - BDL-2612-01132', bodyText: 'Voici votre alerte', receivedAt: '2026-12-07T00:00:05Z', labels: ['INBOX'] };
    expect(isSellsyAlert(alert)).toBe(true);
    expect(isSellsyNotification(alert)).toBe(false);
    expect(buildSalesDigest([alert]).ids).toEqual([]);
  });
});
