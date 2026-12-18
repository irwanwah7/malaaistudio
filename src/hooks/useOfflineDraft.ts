import { useEffect, useState } from 'react';

export interface StoredDraftEnvelope<T> {
  savedAt: number;
  data: T;
}

const DRAFT_PREFIX = 'malahotspot_draft_v1_';

export function readOfflineDraft<T>(draftKey: string): StoredDraftEnvelope<T> | null {
  if (!draftKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${draftKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<T>;
    if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.data) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeOfflineDraft<T>(draftKey: string, data: T): void {
  if (!draftKey || typeof window === 'undefined') return;
  try {
    const envelope: StoredDraftEnvelope<T> = {
      savedAt: Date.now(),
      data,
    };
    window.localStorage.setItem(`${DRAFT_PREFIX}${draftKey}`, JSON.stringify(envelope));
  } catch {
    // Abaikan jika localStorage penuh / diblokir
  }
}

export function clearOfflineDraft(draftKey: string): void {
  if (!draftKey || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${draftKey}`);
  } catch {
    // Abaikan
  }
}

export function formatDraftTimeWita(savedAtMs: number): string {
  const wita = new Date(savedAtMs + 8 * 60 * 60 * 1000);
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} WITA`;
}

export function useOfflineDraftAutoSave<T>({
  draftKey,
  enabled,
  data,
  hasContent,
}: {
  draftKey: string;
  enabled: boolean;
  data: T;
  hasContent: boolean;
}): {
  pendingDraft: StoredDraftEnvelope<T> | null;
  dismissPendingDraft: () => void;
  markRestored: () => void;
} {
  const [pendingDraft, setPendingDraft] = useState<StoredDraftEnvelope<T> | null>(null);
  const [checkedKey, setCheckedKey] = useState('');

  useEffect(() => {
    if (!enabled || !draftKey) {
      setPendingDraft(null);
      setCheckedKey('');
      return;
    }
    if (checkedKey !== draftKey) {
      const existing = readOfflineDraft<T>(draftKey);
      setPendingDraft(existing);
      setCheckedKey(draftKey);
    }
  }, [checkedKey, draftKey, enabled]);

  useEffect(() => {
    if (!enabled || !draftKey || checkedKey !== draftKey) return;
    if (pendingDraft) return;
    if (!hasContent) return;
    const timer = window.setTimeout(() => {
      writeOfflineDraft(draftKey, data);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [checkedKey, data, draftKey, enabled, hasContent, pendingDraft]);

  return {
    pendingDraft,
    dismissPendingDraft: () => {
      clearOfflineDraft(draftKey);
      setPendingDraft(null);
    },
    markRestored: () => {
      setPendingDraft(null);
    },
  };
}
