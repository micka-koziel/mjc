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
