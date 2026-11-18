import { useEffect, useState } from 'react';

import { supabase } from '../utils/supabase';

// The driver's live KYC photo from the website application, used as their profile picture.
// Signed URLs last an hour; cache one per user so tabs do not refetch on every mount.
const TTL_SECONDS = 60 * 60;
const cache = new Map<string, { url: string | null; expires: number }>();

async function fetchProfilePhoto(userId: string) {
  const hit = cache.get(userId);
  if (hit && hit.expires > Date.now()) return hit.url;

  let url: string | null = null;
  const { data: path, error } = await supabase.rpc('my_partner_selfie_path');
  if (!error && typeof path === 'string' && path) {
    const signed = await supabase.storage.from('partner-documents').createSignedUrl(path, TTL_SECONDS);
    url = signed.data?.signedUrl ?? null;
  }
  // Refresh a few minutes before the signed link expires; retry sooner when nothing was found.
  cache.set(userId, { url, expires: Date.now() + (url ? TTL_SECONDS - 300 : 120) * 1000 });
  return url;
}

export function useProfilePhoto(userId: string | undefined, enabled = true) {
  const [url, setUrl] = useState<string | null>(() => (userId ? (cache.get(userId)?.url ?? null) : null));

  useEffect(() => {
    if (!userId || !enabled) return;
    let alive = true;
    fetchProfilePhoto(userId)
      .then((next) => {
        if (alive) setUrl(next);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, enabled]);

  return url;
}
