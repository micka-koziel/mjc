'use client';

import { useMemo, useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { useToast } from '@/shared/hooks/useToast';
import { brandConfig } from '@/features/brand/brand';
import { ConfirmButton } from '@/shared/components/ConfirmButton';
import { cn } from '@/shared/utils/cn';
import { ACTIVITY_KINDS, buildSalesDigest } from '../lib/sellsy';

/**
 * Équipe commerciale (notifications Sellsy), en trois pièces (Pam, 29/11) :
 *  - SalesTeamBand : bandeau d'une ligne en tête de « À traiter » — un coup
 *    d'œil, la liste garde toute la hauteur ;
 *  - TeamRequestRow : ce que l'équipe attend de Carine, DANS la liste
 *    « À traiter », classé comme une action (un seul endroit où agir) ;
 *  - SalesDigestPanel : le « Point équipe » complet, dans le volet de droite,
 *    avec la validation qui supprime les notifications.
 */

const chip = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold';
const btn = 'h-8 shrink-0 rounded-lg px-3 text-xs font-semibold';

export function useSalesDigest() {
  const { messages, assistantSettings } = useApp();
  const notWon = assistantSettings?.priorities?.notWon;
  return useMemo(() => {
    const inbox = (messages || []).filter((m) => Array.isArray(m.labels) && m.labels.includes('INBOX'));
    const d = buildSalesDigest(inbox, { ownerFirstName: brandConfig.client.ownerFirstName || 'Carine' });
    // Corrections de Carine : « pas gagnée » (Réglages → Priorités).
    const no = new Set((notWon || []).map((c) => String(c).toLowerCase()));
    return { ...d, wins: d.wins.filter((w) => !no.has(String(w.client || '').toLowerCase())) };
  }, [messages, notWon]);
}

/** « ✕ pas gagnée » : Alice retient la correction. */
function useNotWon() {
  const { assistantSettings } = useApp();
  const { showToast } = useToast();
  return async (client) => {
    try {
      const p = assistantSettings.priorities;
      await assistantSettings.save('priorities', { ...p, notWon: [...(p.notWon || []), String(client).toLowerCase()] });
      showToast({ message: `Noté : ${client} n’est pas une commande gagnée.`, variant: 'success' });
    } catch (err) {
      showToast({ message: `Correction non enregistrée : ${err.message}`, variant: 'error' });
    }
  };
}

function useAddTeamTodo() {
  const { service } = useApp();
  const { showToast } = useToast();
  return async (req) => {
    try {
      await service.createTodo({
        text: `${req.client} : ${String(req.text).replace(/^…\s*/, '')}`.slice(0, 200),
        details: `Annoncé au client par ${req.actor} (Sellsy).`,
        todo_kind: 'Ponctuel',
        due_date: new Date().toISOString().slice(0, 10),
        done: false,
        source_thread_id: req.threadId,
        source_subject: `Sellsy · ${req.client}`,
      });
      showToast({ message: 'Ajoutée à vos tâches.', variant: 'success' });
    } catch (err) {
      showToast({ message: `Tâche non créée : ${err.message}`, variant: 'error' });
    }
  };
}

const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/** Bandeau d'une ligne : qui a fait quoi, d'un coup d'œil. */
export function SalesTeamBand({ digest, onOpen }) {
  if (!digest.ids.length) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group mb-2 flex w-full shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-primary/25 bg-primary-soft/40 px-3 py-2 text-left transition-colors hover:border-primary/50 hover:bg-primary-soft/70"
    >
      <span className="flex -space-x-1.5" aria-hidden="true">
        {digest.people.slice(0, 3).map((p) => (
          <span key={p.name} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-surface bg-primary text-[10px] font-bold text-primary-foreground">
            {initials(p.name)}
          </span>
        ))}
      </span>
      <span className="text-sm font-semibold text-foreground">Équipe commerciale</span>
      <span className="flex flex-wrap items-center gap-1.5">
        {digest.people.map((p) => (
          <span key={p.name} className={cn(chip, 'bg-surface text-foreground')}>
            {p.name.split(' ')[0]} · {p.total}
          </span>
        ))}
        {digest.wins.length > 0 && (
          <span className={cn(chip, 'bg-success/15 text-success')}>
            {digest.wins.length} commande{digest.wins.length > 1 ? 's' : ''} gagnée{digest.wins.length > 1 ? 's' : ''}
          </span>
        )}
        {digest.forYou.length > 0 && (
          <span className={cn(chip, 'bg-primary text-primary-foreground')}>
            {digest.forYou.length} pour vous
          </span>
        )}
      </span>
      <span className="ml-auto text-xs font-semibold text-link group-hover:underline">Point équipe →</span>
    </button>
  );
}

/** Demande de l'équipe, dans la liste « À traiter ». */
export function TeamRequestRow({ rank, item, onOpen }) {
  const add = useAddTeamTodo();
  const r = item.request;
  return (
    <li className="row-pad flex items-start gap-3 rounded-xl border border-primary/25 bg-background px-3">
      <span className="w-5 shrink-0 text-center text-xs font-bold tabular-nums text-muted">{rank}</span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold text-foreground">{r.client}</span>
          <span className={cn(chip, 'bg-primary-soft text-primary')}>Équipe · {String(r.actor).split(' ')[0]}</span>
        </p>
        <p className="mt-0.5 text-sm text-muted">« {r.text} »</p>
        <p className="mt-1 text-[11px] text-muted">{item.reasons.join(' · ')}</p>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
        <button type="button" onClick={() => add(r)} className={cn(btn, 'bg-primary text-primary-foreground hover:opacity-90')}>
          + Tâche
        </button>
        <button type="button" onClick={() => onOpen(r.threadId)} className={cn(btn, 'border border-border text-foreground hover:bg-elevated')}>
          Voir
        </button>
      </div>
    </li>
  );
}

const day = (ms) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);

/** « Point équipe » complet, dans le volet de droite. */
export function SalesDigestPanel({ digest, onClose, onOpenThread }) {
  const { service } = useApp();
  const { showToast } = useToast();
  const add = useAddTeamTodo();
  const markNotWon = useNotWon();
  const [busy, setBusy] = useState(false);

  async function validateAndDelete() {
    setBusy(true);
    let failed = 0;
    const ids = [...digest.ids];
    for (let i = 0; i < ids.length; i += 5) {
      const res = await Promise.allSettled(ids.slice(i, i + 5).map((id) => service.applyAction(id, 'trash')));
      failed += res.filter((x) => x.status === 'rejected').length;
    }
    setBusy(false);
    if (failed) showToast({ message: `${ids.length - failed} notifications supprimées, ${failed} en échec.`, variant: 'error' });
    else {
      showToast({ message: `${ids.length} notifications Sellsy supprimées.`, variant: 'success' });
      onClose();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Point équipe commerciale</h2>
          <p className="text-xs text-muted">
            {digest.ids.length} notifications Sellsy
            {digest.period ? ` · du ${day(digest.period.from)} au ${day(digest.period.to)}` : ''}
            {digest.overdueIds.length > 0 && ` · ${digest.overdueIds.length} « En retard » ignorée${digest.overdueIds.length > 1 ? 's' : ''}`}
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-elevated hover:text-foreground" aria-label="Fermer">
          ✕
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {digest.forYou.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary">Pour vous</h3>
            <ul className="space-y-2">
              {digest.forYou.map((f) => (
                <li key={f.threadId} className="flex items-start gap-3 rounded-xl border border-primary/25 bg-surface px-3 py-2.5">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold text-foreground">{f.client}</p>
                    <p className="text-muted">« {f.text} »</p>
                  </div>
                  <button type="button" onClick={() => add(f)} className={cn(btn, 'bg-primary text-primary-foreground hover:opacity-90')}>
                    + Tâche
                  </button>
                  <button type="button" onClick={() => onOpenThread(f.threadId)} className={cn(btn, 'border border-border text-foreground hover:bg-elevated')}>
                    Voir
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {digest.wins.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-success">Commandes gagnées</h3>
            <div className="flex flex-wrap gap-1.5">
              {digest.wins.map((w) => (
                <span key={w.client} className={cn(chip, 'bg-success/15 px-2.5 py-1 text-xs text-success')}>
                  {w.client} · {String(w.actor).split(' ')[0]}
                  <button
                    type="button"
                    onClick={() => markNotWon(w.client)}
                    title="Pas gagnée : Alice retiendra la correction"
                    aria-label={`${w.client} n'est pas une commande gagnée`}
                    className="ml-1 rounded-full px-1 text-success/70 hover:bg-success/20 hover:text-danger"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </section>
        )}

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Activité</h3>
          <div className="space-y-3">
            {digest.people.map((p) => (
              <PersonActivity key={p.name} person={p} onOpenThread={onOpenThread} />
            ))}
          </div>
        </section>

        {digest.opens.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Documents ouverts par les clients</h3>
            <ul className="space-y-1 text-sm">
              {digest.opens.map((o) => (
                <li key={`${o.who}|${o.doc}`} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold text-foreground">{o.doc}</span>
                  <span className="text-muted">
                    {o.who}
                    {o.times > 1 ? ` · ${o.times} fois` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3">
        <p className="text-xs text-muted">Résumé lu ? Les notifications qui ont servi peuvent partir.</p>
        <ConfirmButton
          className={cn(btn, 'h-9 bg-primary text-primary-foreground hover:opacity-90')}
          disabled={busy}
          onConfirm={validateAndDelete}
          confirmLabel={`Supprimer les ${digest.ids.length}`}
          ariaLabel="Valider le résumé et supprimer les notifications Sellsy"
        >
          {busy ? 'Suppression…' : 'Valider et supprimer les notifications'}
        </ConfirmButton>
      </footer>
    </div>
  );
}

/** Même libellé plusieurs fois (ex. deux devis GROUPE VYV) → une pastille « ×2 », qui ouvre le plus récent. */
function groupItems(items = []) {
  const map = new Map();
  for (const it of items) {
    const g = map.get(it.label) || { label: it.label, n: 0, threadId: it.threadId };
    g.n += 1;
    g.threadId = it.threadId;
    map.set(it.label, g);
  }
  return [...map.values()];
}

/** Fiche d'une personne : chaque chiffre détaillé, chaque client cliquable (demande de Carine, 29/11). */
function PersonActivity({ person: p, onOpenThread }) {
  return (
    <article className="rounded-xl border border-border bg-surface p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{initials(p.name)}</span>
        <div>
          <p className="text-sm font-semibold text-foreground">{p.name}</p>
          <p className="text-[11px] text-muted">{p.total} actions</p>
        </div>
      </div>
      <dl className="space-y-2">
        {ACTIVITY_KINDS.filter(([k]) => p.items?.[k]?.length).map(([k, one, many]) => {
          const n = p.counts[k];
          return (
            <div key={k} className="grid gap-1 sm:grid-cols-[9.5rem_1fr] sm:gap-3">
              <dt>
                <span className={cn(chip, 'bg-primary-soft text-primary')}>
                  {n} {n > 1 ? many : one}
                </span>
              </dt>
              <dd className="flex flex-wrap gap-1">
                {groupItems(p.items[k]).map((g) => (
                  <button
                    key={g.label}
                    type="button"
                    onClick={() => onOpenThread(g.threadId)}
                    title="Voir la notification"
                    className="rounded-md border border-border bg-background px-1.5 py-0.5 text-left text-xs text-foreground transition-colors hover:border-primary hover:text-primary"
                  >
                    {g.label}
                    {g.n > 1 && <span className="ml-1 font-semibold text-muted">×{g.n}</span>}
                  </button>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}
