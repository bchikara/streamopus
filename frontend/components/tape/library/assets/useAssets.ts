'use client';

import { useCallback, useEffect, useState } from 'react';
import * as A from '@/lib/assets/api';
import type { Asset, AssetFolder, AssetStorage } from '@/lib/assets/library';
import { logger } from '@/lib/logger';
import { LoadError } from '@/lib/net/loadError';

/**
 * The asset library's data for the Assets view and the pickers: loaded once per mount, then kept in step
 * with each change the person makes (no reload after a rename or a move). Every action answers a plain
 * message on failure, or null.
 */

export interface AssetsState {
  assets: Asset[] | null;
  folders: AssetFolder[];
  storage: AssetStorage | null;
  /** Why the last load failed, or null. */
  failed: LoadError | null;
  uploading: number;
  reload: () => Promise<void>;
  upload: (files: File[], folderId: string | null) => Promise<{ added: Asset[]; message: string | null }>;
  patch: (id: string, p: { name?: string; tags?: string[]; folderId?: string | null }) => Promise<string | null>;
  remove: (id: string, force: boolean) => Promise<A.Result<true>>;
  newFolder: (parentId: string | null) => Promise<AssetFolder | string>;
  patchFolder: (id: string, p: { name?: string; parentId?: string | null }) => Promise<string | null>;
  removeFolder: (id: string) => Promise<string | null>;
}

export function useAssets(): AssetsState {
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [folders, setFolders] = useState<AssetFolder[]>([]);
  const [storage, setStorage] = useState<AssetStorage | null>(null);
  const [failed, setFailed] = useState<LoadError | null>(null);
  const [uploading, setUploading] = useState(0);

  const reload = useCallback(async () => {
    const d = await A.loadLibrary();
    if (d instanceof LoadError) { setFailed(d); return; }
    setFailed(null);
    setAssets(d.assets);
    setFolders(d.folders);
    setStorage(d.storage);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const replace = (next: Asset) => setAssets((cur) => (cur ?? []).map((a) => (a.id === next.id ? next : a)));

  const upload: AssetsState['upload'] = async (files, folderId) => {
    const added: Asset[] = [];
    let message: string | null = null;
    setUploading((n) => n + files.length);
    for (const f of files) {
      const r = await A.uploadToLibrary(f, folderId);
      setUploading((n) => n - 1);
      if (r.ok) { added.push(r.value); setAssets((cur) => [r.value, ...(cur ?? [])]); } else { message = `${f.name}: ${r.message}`; logger.warn('asset upload refused', { message: r.message }); }
    }
    if (added.length) void A.loadLibrary().then((d) => { if (!(d instanceof LoadError)) setStorage(d.storage); });
    return { added, message };
  };

  const patch: AssetsState['patch'] = async (id, p) => {
    const r = await A.updateAsset(id, p);
    if (!r.ok) return r.message;
    replace(r.value);
    return null;
  };

  const remove: AssetsState['remove'] = async (id, force) => {
    const r = await A.deleteAsset(id, force);
    if (r.ok) setAssets((cur) => (cur ?? []).filter((a) => a.id !== id));
    return r;
  };

  const newFolder: AssetsState['newFolder'] = async (parentId) => {
    const r = await A.createFolder(null, parentId);
    if (!r.ok) return r.message;
    setFolders((cur) => [...cur, r.value]);
    return r.value;
  };

  const patchFolder: AssetsState['patchFolder'] = async (id, p) => {
    const r = await A.updateFolder(id, p);
    if (!r.ok) return r.message;
    setFolders((cur) => cur.map((f) => (f.id === id ? r.value : f)));
    return null;
  };

  const removeFolder: AssetsState['removeFolder'] = async (id) => {
    const r = await A.deleteFolder(id);
    if (!r.ok) return r.message;
    await reload();
    return null;
  };

  return { assets, folders, storage, failed, uploading, reload, upload, patch, remove, newFolder, patchFolder, removeFolder };
}
