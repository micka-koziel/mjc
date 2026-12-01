'use client';

import { useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { brandConfig } from '@/features/brand/brand';
import { IMAP_MAILBOX, SIMULATED_MAILBOX } from '@/services';
import { Button } from '@/shared/components/Button';
import { useToast } from '@/shared/hooks/useToast';

const field = 'w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted';
const OTHER = '__autre__';

/**
 * « Passer une commande fournisseur » : on choisit le fournisseur, on dit ce
 * qu'il faut en quelques mots, l'IA rédige l'e-mail à partir des commandes
 * précédentes à ce fournisseur. On relit, on corrige, puis on envoie (boîte
 * simulée) ou on l'ouvre dans sa messagerie habituelle pour joindre le fichier.
 */
export function SupplierOrderDialog({ onClose }) {
  const { service, mode } = useApp();
  const { showToast } = useToast();
  const suppliers = brandConfig.suppliers || [];
  const [choice, setChoice] = useState(suppliers[0]?.email || OTHER);
  const [other, setOther] = useState({ name: '', email: '' });
  const [request, setRequest] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const canSend = mode === 'demo' || SIMULATED_MAILBOX || IMAP_MAILBOX;

  const supplier = choice === OTHER ? { name: other.name.trim() || other.email.trim(), email: other.email.trim() } : suppliers.find((s) => s.email === choice);
  const validSupplier = Boolean(supplier?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supplier.email));

  async function prepare(e) {
    e.preventDefault();
    if (!validSupplier) return;
    setBusy(true);
    setError(null);
    try {
      const r = await service.draftSupplierOrder({ supplier, request });
      setDraft({ subject: r.subject, body: r.body, examples: r.examples || 0, alert: r.alert || null });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await service.sendSupplierOrder({ supplier, subject: draft.subject, body: draft.body });
      showToast({ message: `Commande envoyée à ${supplier.name}.`, variant: 'success' });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`);
      showToast({ message: 'E-mail copié.', variant: 'success' });
    } catch {
      setError('Copie impossible : sélectionnez le texte à la main.');
    }
  }

  const recipients = supplier ? [supplier.email, ...(supplier.to || [])].filter(Boolean) : [];
  const cc = supplier?.cc || [];
  const mailto = draft
    ? `mailto:${recipients.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(draft.subject)}${cc.length ? `&cc=${cc.map(encodeURIComponent).join(',')}` : ''}&body=${encodeURIComponent(draft.body)}`
    : '#';
  const needsFile = draft && /ci-joint|en pi[eè]ce jointe/i.test(draft.body);

  return (
    <div role="dialog" aria-modal="true" aria-label="Passer une commande fournisseur" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-surface p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">Passer une commande fournisseur</h2>
          <button type="button" onClick={onClose} className="text-sm text-muted hover:text-foreground" aria-label="Fermer">
            ✕
          </button>
        </div>

        {!draft ? (
          <form onSubmit={prepare} className="space-y-3">
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-foreground">Fournisseur</legend>
              <div className="space-y-1">
                {suppliers.map((s) => (
                  <label key={s.email} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-soft/40">
                    <input type="radio" name="supplier" value={s.email} checked={choice === s.email} onChange={() => setChoice(s.email)} className="mt-1" />
                    <span>
                      <span className="font-semibold">{s.name}</span>
                      {s.what && <span className="text-muted"> · {s.what}</span>}
                      <span className="block text-xs text-muted">
                        {[s.email, ...(s.to || [])].join(', ')}
                        {s.cc?.length ? ` · copie : ${s.cc.join(', ')}` : ''}
                      </span>
                      {s.note && choice === s.email && <span className="mt-1 block text-xs font-semibold text-primary">Bon à savoir : {s.note}</span>}
                    </span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary-soft/40">
                  <input type="radio" name="supplier" checked={choice === OTHER} onChange={() => setChoice(OTHER)} />
                  Autre fournisseur
                </label>
                {choice === OTHER && (
                  <div className="grid grid-cols-2 gap-2 pl-6">
                    <input className={`${field} h-9`} placeholder="Nom (ex. Rubans & Co)" value={other.name} onChange={(e) => setOther({ ...other, name: e.target.value })} />
                    <input className={`${field} h-9`} type="email" placeholder="Adresse e-mail" value={other.email} onChange={(e) => setOther({ ...other, email: e.target.value })} />
                  </div>
                )}
              </div>
            </fieldset>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-foreground">Ce qu’il vous faut</span>
              <textarea
                className={`${field} min-h-24 py-2`}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                placeholder="ex. 200 livrets, comme d’habitude"
                maxLength={1500}
              />
              <span className="mt-1 block text-xs text-muted">Quelques mots suffisent : {brandConfig.assistant.name} reprend les précisions de vos commandes précédentes.</span>
            </label>
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                Annuler
              </Button>
              <Button type="submit" isLoading={busy} disabled={!validSupplier}>
                Préparer l’e-mail
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted">
              À : <span className="font-semibold text-foreground">{supplier.name}</span> &lt;{recipients.join(', ')}&gt;
              {cc.length ? ` · copie : ${cc.join(', ')}` : ''} ·{' '}
              {draft.examples ? `rédigé d’après vos ${draft.examples} dernières commandes` : 'aucune commande précédente trouvée'}
            </p>
            {draft.alert && (
              <p role="status" className="rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2 text-sm font-medium text-foreground">
                {brandConfig.assistant.name} : {draft.alert}
              </p>
            )}
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-foreground">Objet</span>
              <input className={`${field} h-9`} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-foreground">Message</span>
              <textarea className={`${field} min-h-56 py-2`} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
            </label>
            {needsFile && (
              <p className="rounded-lg bg-primary-soft/60 px-3 py-2 text-xs text-foreground">
                Le message parle d’un fichier joint : utilisez « Ouvrir dans ma messagerie » pour l’ajouter avant l’envoi.
              </p>
            )}
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setDraft(null)}>
                Modifier la demande
              </Button>
              <Button type="button" variant="secondary" onClick={copy}>
                Copier
              </Button>
              <a href={mailto} className="inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium text-foreground transition-colors hover:bg-elevated">
                Ouvrir dans ma messagerie
              </a>
              {canSend && (
                <Button type="button" onClick={send} isLoading={busy}>
                  Envoyer
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
