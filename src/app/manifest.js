import { brandConfig } from '@/features/brand/brand';

// Export statique (Netlify) : le manifeste est produit une fois au build.
export const dynamic = 'force-static';

/**
 * Mode « application » (retour de Carine, 04/12) : le navigateur propose
 * « Installer l'application » ; elle s'ouvre alors dans sa propre fenêtre,
 * avec son icône, comme une appli du téléphone ou de l'ordinateur.
 */
export default function manifest() {
  const name = brandConfig.client.productName;
  return {
    name,
    short_name: name,
    description: `${name} — gestion des e-mails assistée par IA`,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#a9883a',
    lang: 'fr',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
