'use client';

import { useMemo, useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { useToast } from '@/shared/hooks/useToast';
import { ConfirmButton } from '@/shared/components/ConfirmButton';
import { cn } from '@/shared/utils/cn';
import { buildEshopDigest, formatEuros } from '../lib/eshop';

/**
 * Commandes de l'eshop (demande de Carine) : même principe que l'équipe
 * commerciale — un bandeau d'une ligne au-dessus de « À traiter », le détail
 * dans le volet de droite, puis validation : la commande est classée dans
 * « 08 Vente / eshop », les 3 e-mails techniques partent à la corbeille.
 */

const chip = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold';
const btn = 'h-8 shrink-0 rounded-lg px-3 text-xs font-semibold';

export function useEshopDigest() {
  const { messages } = useApp();
  return useMemo(() => buildEshopDigest((messages || []).filter((m) => Array.isArray(m.labels) && m.labels.includes('INBOX'))), [messages]);
}

function BagIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8h12l-1 12H7z" />
      <path d="M9 8a3 3 0 0 1 6 0" />
    </svg>
  );
}

/** Bandeau d'une ligne. */
export function EshopBand({ digest, onOpen }) {
  if (!digest.orders.length) return null;
  const n = digest.orders.length;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group mb-2 flex w-full shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-left transition-colors hover:border-accent/50 hover:bg-accent/15"
    >
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <BagIcon />
      </span>
      <span className="text-sm font-semibold text-foreground">Commandes eshop</span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className={cn(chip, 'bg-surface text-foreground')}>
          {n} commande{n > 1 ? 's' : ''}
        </span>
        <span className={cn(chip, 'bg-surface text-foreground')}>{formatEuros(digest.total)}</span>
      </span>
      <span className="ml-auto text-xs font-semibold text-link group-hover:underline">Voir les commandes →</span>
    </button>
  );
}

const when = (v) => {
  const ms = typeof v === 'number' ? v : v?.toMillis ? v.toMillis() : v?.seconds ? v.seconds * 1000 : Date.parse(v);
  return Number.isFinite(ms) ? new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms) : '';
};

function OrderCard({ order: o, onOpenThread }) {
  return (
    <article className="rounded-xl border border-border bg-surface p-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-sm font-semibold text-foreground">{o.customer || 'Client'}</h3>
        <span className="text-xs text-muted">
          {o.ref} · {when(o.at)}
        </span>
        <span className="ml-auto text-base font-semibold text-foreground">{formatEuros(o.total)}</span>
      </div>

      <ul className="mt-2 space-y-0.5 text-sm">
        {o.items.map((i) => (
          <li key={i.name} className="flex gap-2">
            <span className="w-8 shrink-0 text-right font-semibold tabular-nums text-primary">{i.qty}×</span>
            <span className="min-w-0 flex-1 text-foreground">{i.name}</span>
            <span className={cn('shrink-0 tabular-nums', i.amount < 0 ? 'text-success' : 'text-muted')}>{formatEuros(i.amount)}</span>
          </li>
        ))}
      </ul>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {o.shippingMode && (
          <span className={cn(chip, 'bg-primary-soft text-primary')}>
            {o.shippingMode} · {o.shippingCost ? formatEuros(o.shippingCost) : 'offerte'}
          </span>
        )}
        {o.payment && <span className={cn(chip, 'bg-elevated text-muted')}>Payé : {o.payment.replace(/\s*\(.*\)$/, '')}</span>}
      </div>

      <dl className="mt-2 grid gap-x-3 gap-y-0.5 text-xs sm:grid-cols-[6.5rem_1fr]">
        <dt className="font-semibold text-foreground">Livraison</dt>
        <dd className="text-muted">{o.delivery || '—'}</dd>
        <dt className="font-semibold text-foreground">Facturation</dt>
        <dd className="text-muted">{o.sameAddress ? 'identique' : o.billing || '—'}</dd>
        {o.email && (
          <>
            <dt className="font-semibold text-foreground">Contact</dt>
            <dd className="text-muted">{o.email}</dd>
          </>
        )}
      </dl>

      <button type="button" onClick={() => onOpenThread(o.threadId)} className="mt-2 text-xs font-semibold text-link hover:underline">
        Voir l’e-mail de commande
      </button>
    </article>
  );
}

/** Volet « Commandes eshop ». */
export function EshopPanel({ digest, onClose, onOpenThread }) {
  const { service } = useApp();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const n = digest.orders.length;

  async function validate() {
    setBusy(true);
    const jobs = [...digest.orderIds.map((id) => [id, 'file_eshop']), ...digest.technicalIds.map((id) => [id, 'trash'])];
    let failed = 0;
    for (let i = 0; i < jobs.length; i += 5) {
      const res = await Promise.allSettled(jobs.slice(i, i + 5).map(([id, action]) => service.applyAction(id, action)));
      failed += res.filter((x) => x.status === 'rejected').length;
    }
    setBusy(false);
    if (failed) showToast({ message: `${jobs.length - failed} e-mails traités, ${failed} en échec.`, variant: 'error' });
    else {
      showToast({ message: `${n} commande${n > 1 ? 's' : ''} classée${n > 1 ? 's' : ''} dans « 08 Vente / eshop », ${digest.technicalIds.length} e-mails techniques supprimés.`, variant: 'success' });
      onClose();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Commandes eshop</h2>
          <p className="text-xs text-muted">
            {n} commande{n > 1 ? 's' : ''} · {formatEuros(digest.total)} · {digest.ids.length} e-mails reçus
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-elevated hover:text-foreground" aria-label="Fermer">
          ✕
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {digest.orders.map((o) => (
          <OrderCard key={o.id} order={o} onOpenThread={onOpenThread} />
        ))}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3">
        <p className="max-w-xs text-xs text-muted">
          Les {n} commandes iront dans « 08 Vente / eshop », les {digest.technicalIds.length} e-mails techniques à la corbeille.
        </p>
        <ConfirmButton
          className={cn(btn, 'h-9 bg-primary text-primary-foreground hover:opacity-90')}
          disabled={busy}
          onConfirm={validate}
          confirmLabel="Confirmer"
          ariaLabel="Classer les commandes et supprimer les e-mails techniques"
        >
          {busy ? 'Classement…' : 'Valider et classer'}
        </ConfirmButton>
      </footer>
    </div>
  );
}
