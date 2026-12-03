'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { useToast } from '@/shared/hooks/useToast';
import { fold } from '@/shared/utils/text-fold';

let cache = null; // dossiers gardés pendant la session

/**
 * « Classer » : range la conversation dans un des dossiers de la boîte
 * (arborescence OVH de Carine, ex. « Vente › eShop »), comme dans Outlook.
 * Retour de Carine (03/12) : ne plus garder Outlook ouvert à côté pour classer.
 */
export function ClassifyButton({ thread, onDone }) {
  const { service } = useApp();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(cache);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    if (!open || data || !service?.listMailFolders) return;
    service
      .listMailFolders()
      .then((r) => {
        cache = r;
        setData(r);
      })
      .catch((e) => setData({ folders: [], error: e.message }));
  }, [open, data, service]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const list = useMemo(() => {
    const all = data?.folders || [];
    const words = fold(q).split(/\s+/).filter(Boolean);
    return words.length ? all.filter((f) => words.every((w) => fold(f.label).includes(w))) : all;
  }, [data, q]);

  async function classify(folder) {
    setBusy(true);
    const ids = (thread?.messages || []).filter((m) => (m.labels || []).includes('INBOX')).map((m) => m.id);
    try {
      for (const id of ids) await service.moveToFolder(id, folder.path);
      showToast({ message: `Classé dans « ${folder.label} ».`, variant: 'success' });
      setOpen(false);
      onDone?.();
    } catch (e) {
      showToast({ message: e.message, variant: 'error' });
    } finally {
      setBusy(false);
    }
  }

  if (!service?.moveToFolder) return null;
  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="h-9 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-elevated"
      >
        Classer
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-72 rounded-xl border border-border bg-surface p-2 shadow-xl">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Chercher un dossier…"
            className="mb-1.5 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm"
          />
          {!data ? (
            <p className="px-2 py-3 text-xs text-muted">Chargement des dossiers…</p>
          ) : data.readOnly ? (
            <p className="px-2 py-3 text-xs text-muted">Le classement sera activé à la fin de la période de vérification.</p>
          ) : data.error ? (
            <p className="px-2 py-3 text-xs text-danger">{data.error}</p>
          ) : list.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">Aucun dossier.</p>
          ) : (
            <ul className="max-h-[50vh] overflow-y-auto">
              {list.map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => classify(f)}
                    style={{ paddingLeft: `${0.5 + (q ? 0 : f.depth) * 0.9}rem` }}
                    className="block w-full truncate rounded-md py-1.5 pr-2 text-left text-sm text-foreground hover:bg-primary-soft disabled:opacity-50"
                    title={f.label}
                  >
                    {q ? f.label : f.label.split(' › ').pop()}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
