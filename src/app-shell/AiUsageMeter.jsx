'use client';

import { useEffect, useState } from 'react';

const usd = (n) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n || 0);
const day = (ms) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(ms);

/**
 * Compteur de dépense IA (clé Anthropic de la cliente), toujours visible dans
 * la barre latérale ; rafraîchi toutes les minutes et au retour sur l'onglet.
 * Clic : le détail par usage. Montants estimés par l'application (jetons ×
 * tarif public) ; la facture Anthropic fait foi.
 */
export function AiUsageMeter({ service }) {
  const [u, setU] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!service?.getAiUsage) return undefined;
    let alive = true;
    const load = () => service.getAiUsage().then((r) => alive && setU(r)).catch(() => {});
    load();
    // Coût : pas d'appel quand l'onglet est caché, et toutes les 5 minutes au plus.
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 300000);
    const onFocus = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [service]);

  if (!u) return null;
  const ratio = u.capUsd ? Math.min(1, u.month.costUsd / u.capUsd) : null;
  return (
    <div className="rounded-lg border border-border px-2.5 py-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="block w-full text-left" aria-expanded={open}>
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-semibold text-foreground">Dépense IA</span>
          <span className="font-semibold tabular-nums text-foreground">{usd(u.key.costUsd)}</span>
        </span>
        <span className="block text-[11px] text-muted">
          sur la clé{u.key.last4 ? ` …${u.key.last4}` : ''}
          {u.key.sinceMs ? ` depuis le ${day(u.key.sinceMs)}` : ''}
        </span>
        {ratio !== null && (
          <span className="mt-1.5 block" title={`Ce mois : ${usd(u.month.costUsd)} sur un plafond de ${usd(u.capUsd)}`}>
            <span className="block h-1.5 overflow-hidden rounded-full bg-elevated">
              <span
                className={`block h-full rounded-full ${ratio >= 0.8 ? 'bg-danger' : 'bg-primary'}`}
                style={{ width: `${Math.max(2, Math.round(ratio * 100))}%` }}
              />
            </span>
            <span className="mt-0.5 block text-[11px] text-muted">
              Ce mois : {usd(u.month.costUsd)} / plafond {usd(u.capUsd)}
            </span>
          </span>
        )}
      </button>
      {open && (
        <div className="mt-2 space-y-0.5 border-t border-border pt-2 text-[11px]">
          {u.byFn.length === 0 && <p className="text-muted">Aucun appel ce mois-ci.</p>}
          {u.byFn.map((f) => (
            <p key={f.label} className="flex justify-between gap-2">
              <span className="truncate text-muted">
                {f.label} ({f.calls})
              </span>
              <span className="tabular-nums text-foreground">{usd(f.costUsd)}</span>
            </p>
          ))}
          <p className="pt-1 text-muted">Estimation de l’application ; la facture Anthropic fait foi.</p>
        </div>
      )}
    </div>
  );
}
