'use client';

import { useEffect, useState } from 'react';
import { useApp } from '@/app-shell/AppProviders';
import { FOLDER_PREFIX } from './compute-folder';

let cache = null; // dossiers gardés pendant la session (comme « Classer »)

/**
 * Dossiers de la titulaire (sa vraie arborescence), pour la colonne de
 * gauche de la Mailbox. Retour de Carine (07/12) : « elle ne voit pas les
 * sous-répertoires ».
 * @returns {{id: string, path: string, label: string, name: string, depth: number}[]}
 */
export function useMailFolders() {
  const { service } = useApp();
  const [folders, setFolders] = useState(cache || []);
  useEffect(() => {
    if (cache || !service?.listMailFolders) return undefined;
    let alive = true;
    service
      .listMailFolders()
      .then((r) => {
        cache = (r?.folders || []).map((f) => ({
          ...f,
          id: `${FOLDER_PREFIX}${f.path}`,
          name: String(f.label || f.path).split(' › ').pop(),
        }));
        if (alive) setFolders(cache);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [service]);
  return folders;
}

/**
 * Charge à la demande les e-mails d'un dossier de la titulaire.
 * @returns {{messages: object[], loading: boolean, error: string|null}}
 */
export function useFolderMessages(folderId) {
  const { service } = useApp();
  const [state, setState] = useState({ key: null, messages: [], error: null });
  const isOwn = Boolean(folderId?.startsWith(FOLDER_PREFIX) && service?.loadMailFolder);
  useEffect(() => {
    if (!isOwn) return undefined;
    let alive = true;
    service
      .loadMailFolder(folderId.slice(FOLDER_PREFIX.length))
      .then((r) => alive && setState({ key: folderId, messages: r?.messages || [], error: null }))
      .catch((e) => alive && setState({ key: folderId, messages: [], error: e.message }));
    return () => {
      alive = false;
    };
  }, [folderId, isOwn, service]);
  if (!isOwn) return { messages: [], loading: false, error: null };
  const ready = state.key === folderId;
  return { messages: ready ? state.messages : [], loading: !ready, error: ready ? state.error : null };
}
