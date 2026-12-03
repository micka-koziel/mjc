import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { isEshopMail, isEshopOrder, buildEshopDigest, describeItems } from './eshop';

const data = JSON.parse(fs.readFileSync('config/clients/mjc/demo-mailbox.json', 'utf8'));
const real = data.messages.filter((m) => m.id.startsWith('r-eshop')).map((m) => ({ ...m, receivedAt: -m.minutesAgo }));

describe('commandes eshop (vrais e-mails de Carine)', () => {
  it('détecte les 4 e-mails de chaque commande', () => {
    expect(real).toHaveLength(12);
    expect(real.every(isEshopMail)).toBe(true);
    expect(real.filter(isEshopOrder)).toHaveLength(3);
    expect(isEshopMail({ subject: 'Commande tambours' })).toBe(false);
  });
  const d = buildEshopDigest(real);
  it('3 commandes à classer, 9 e-mails techniques à supprimer', () => {
    expect(d.orderIds).toHaveLength(3);
    expect(d.technicalIds).toHaveLength(9);
    expect(d.total).toBe(217);
  });
  it('lit client, produits, livraison et adresses', () => {
    const [s799, s827, s801] = d.orders;
    expect(s799).toMatchObject({ ref: 'S00799', customer: 'LAMBACH Amandine', total: 57, shippingCost: 8, shippingMode: 'Colissimo (J+4)', sameAddress: true, email: 'amandine.lambach@gmail.com' });
    expect(s799.delivery).toBe('18 rue de la Carrière Thann 68800 France');
    expect(describeItems(s827.items)).toBe('6 × Boîte de 9 chocolats, 2 × Bonhommes à croquer chocolat noisettes au lait');
    expect(s827.shippingMode).toBe('Chronopost (J+2)');
    expect(s801.items.find((i) => /Carte-cadeau/.test(i.name)).amount).toBe(-100);
  });
});

describe('vraies commandes relevées par IMAP (lecture du HTML)', () => {
  const html = `<html><body><p>Bonjour Marthe Corréard,</p>
    <table><tr><td>Voir Commande client</td><td>S00873 - Marthe Corréard</td></tr></table>
    <table>
      <tr><td>Produits</td><td>Quantité</td><td>TTC</td></tr>
      <tr><td><img alt="Product image"></td><td>Boîte de 9 chocolats</td><td>2.0</td><td>18,00 €</td></tr>
      <tr><td></td><td>Calendrier de l'Avent</td><td>1.0</td><td>49,00 €</td></tr>
      <tr><td>Livraison :</td><td>8,00 €</td></tr>
      <tr><td>Total :</td><td>93,00 €</td></tr>
    </table>
    <table><tr><td>Adresse de facturation :</td></tr><tr><td>2 rue X<br>75014 Paris<br>France</td></tr>
    <tr><td>Adresse de livraison :</td></tr><tr><td>2 rue X<br>75014 Paris<br>France</td></tr>
    <tr><td>Mode de livraison :</td><td>Livraison par Colissimo (J+4) (8,00 €)</td></tr></table></body></html>`;
  const m = {
    id: 'r1', threadId: 'r1', subject: 'Mon jardin chocolaté Commande (Ref S00873)', to: ['Boutique <boutique@monjardinchocolate.com>', 'Marthe <m@c.fr>'],
    bodyText: "Bonjour Marthe Corréard,Voir Commande clientS00873 - Marthe CorréardProduitsQuantitéTTCBoîte de 9 chocolats2.018,00 €Calendrier de l'Avent1.049,00 €Total :93,00 €",
    bodyHtml: html, receivedAt: 1,
  };
  it('retrouve produits, montant, livraison et adresses', () => {
    const d = buildEshopDigest([m]);
    expect(d.orders[0]).toMatchObject({ ref: 'S00873', customer: 'Marthe Corréard', total: 93, shippingCost: 8, shippingMode: 'Colissimo (J+4)', sameAddress: true, delivery: '2 rue X 75014 Paris France' });
    expect(describeItems(d.orders[0].items)).toBe("2 × Boîte de 9 chocolats, 1 × Calendrier de l'Avent");
  });
});
