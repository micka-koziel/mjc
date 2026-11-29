'use client';

import { useMemo, useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { useToast } from '@/shared/hooks/useToast';
import { brandConfig } from '@/features/brand/brand';
import { ConfirmButton } from '@/shared/components/ConfirmButton';
import { buildSalesDigest, describeCounts } from '../lib/sellsy';

const btn = 'h-7 rounded-lg px-2.5 text-xs font-semibold';
const primary = `${btn} bg-primary text-primary-foreground hover:opacity-90`;
const secondary = `${btn} border border-border bg-surface text-foreground hover:border-primary`;

/**
 * « Équipe commerciale » : résumé des notifications Sellsy en tête de
 * l'accueil (demande de Carine). Ce que l'équipe attend d'elle, les commandes
 * gagnées, l'activité par personne ; puis, après validation, suppression de
 * toutes les notifications qui ont servi au résumé.
 */
export function SalesDigestCard({ onOpenThread }) {
  const { messages, service } = useApp();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(() => new Set());
  const inbox = useMemo(() => (messages || []).filter((m) => Array.isArray(m.labels) && m.labels.includes('INBOX')), [messages]);
  const d = useMemo(() => buildSalesDigest(inbox, { ownerFirstName: brandConfig.client.ownerFirstName || 'Carine' }), [inbox]);
  if (!d.ids.length) return null;

  async function addTodo(f) {
    try {
      await service.createTodo({
        text: `${f.client} : ${f.text}`.slice(0, 200),
        details: `Annoncé au client par ${f.actor} (Sellsy).`,
        todo_kind: 'Ponctuel',
        due_date: new Date().toISOString().slice(0, 10),
        done: false,
        source_thread_id: f.threadId,
      });
      setAdded((s) => new Set(s).add(f.threadId));
    } catch (err) {
      showToast({ message: `Tâche non créée : ${err.message}`, variant: 'error' });
    }
  }

  async function validateAndDelete() {
    setBusy(true);
    let failed = 0;
    const ids = [...d.ids];
    for (let i = 0; i < ids.length; i += 5) {
      const res = await Promise.allSettled(ids.slice(i, i + 5).map((id) => service.applyAction(id, 'trash')));
      failed += res.filter((r) => r.status === 'rejected').length;
    }
    setBusy(false);
    showToast(
      failed
        ? { message: `${ids.length - failed} notifications supprimées, ${failed} en échec.`, variant: 'error' }
        : { message: `${ids.length} notifications Sellsy supprimées.`, variant: 'success' }
    );
  }

  return (
    <section aria-label="Équipe commerciale" className="mb-2 shrink-0 rounded-xl border border-primary/30 bg-primary-soft/40 p-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-semibold text-foreground">Équipe commerciale</h3>
        <span className="text-xs text-muted">
          {d.ids.length} notification{d.ids.length > 1 ? 's' : ''} Sellsy résumée{d.ids.length > 1 ? 's' : ''}
          {d.overdueIds.length > 0 && ` · ${d.overdueIds.length} « En retard » ignorée${d.overdueIds.length > 1 ? 's' : ''}`}
        </span>
      </div>

      {d.forYou.length > 0 && (
        <div className="mt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Pour vous</p>
          <ol className="mt-1 space-y-1.5">
            {d.forYou.map((f) => (
              <li key={f.threadId} className="rounded-lg bg-surface px-2.5 py-1.5">
                <p className="text-[13px] leading-snug">
                  <span className="font-semibold">{f.client}</span> <span className="text-muted">· {f.actor.split(' ')[0]} a écrit au client :</span> « {f.text} »
                </p>
                <div className="mt-1 flex gap-1.5">
                  {added.has(f.threadId) ? (
                    <span className="self-center text-xs font-semibold text-success">Ajoutée aux tâches ✓</span>
                  ) : (
                    <button type="button" className={primary} onClick={() => addTodo(f)}>
                      + Tâche
                    </button>
                  )}
                  <button type="button" className={secondary} onClick={() => onOpenThread(f.threadId)}>
                    Voir
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {d.wins.length > 0 && (
        <p className="mt-2 text-[13px]">
          <span className="font-semibold text-success">Commandes gagnées :</span> {d.wins.map((w) => w.client).join(', ')}
        </p>
      )}

      <ul className="mt-2 space-y-0.5 text-[13px]">
        {d.people.map((p) => (
          <li key={p.name}>
            <span className="font-semibold">{p.name}</span> : {describeCounts(p.counts)}
          </li>
        ))}
      </ul>

      {open && (
        <div className="mt-2 space-y-1.5 border-t border-border pt-2 text-xs text-muted">
          {d.people.map((p) => (
            <p key={p.name}>
              <span className="font-semibold text-foreground">Clients suivis par {p.name.split(' ')[0]} :</span> {p.clients.join(', ')}
            </p>
          ))}
          {d.opens.length > 0 && (
            <p>
              <span className="font-semibold text-foreground">Documents ouverts par les clients :</span>{' '}
              {d.opens.map((o) => `${o.doc} (${o.who}${o.times > 1 ? `, ${o.times} fois` : ''})`).join(' ; ')}
            </p>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className={secondary} onClick={() => setOpen((v) => !v)}>
          {open ? 'Masquer le détail' : 'Voir le détail'}
        </button>
        <ConfirmButton
          className={primary}
          disabled={busy}
          onConfirm={validateAndDelete}
          confirmLabel={`Supprimer les ${d.ids.length}`}
          ariaLabel="Valider le résumé et supprimer les notifications Sellsy"
        >
          {busy ? 'Suppression…' : 'Valider et supprimer les notifications'}
        </ConfirmButton>
      </div>
    </section>
  );
}
