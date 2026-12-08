import { useEffect, useState, type ChangeEvent } from 'react';
import { Camera, Loader2, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fetchSignedStorageUrl, uploadPrivateFile } from '../services/api';

export function AvatarUploader() {
  const { profile, session, updateProfile } = useAuth();
  const [signedAvatarUrl, setSignedAvatarUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const rawPath = profile?.avatar_url;
    if (!rawPath || !session?.access_token) {
      setSignedAvatarUrl(null);
      return;
    }
    if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
      setSignedAvatarUrl(rawPath);
      return;
    }

    let cancelled = false;
    void fetchSignedStorageUrl(session.access_token, 'profile-avatars', rawPath, 3600)
      .then((res) => {
        if (!cancelled) setSignedAvatarUrl(res.signed_url);
      })
      .catch(() => {
        if (!cancelled) setSignedAvatarUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [profile?.avatar_url, session?.access_token]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session?.access_token) return;

    setError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Profile picture must be PNG, JPEG, or WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Profile picture must be 5 MB or smaller.');
      return;
    }

    setUploading(true);
    try {
      const uploaded = await uploadPrivateFile(session.access_token, 'profile-avatars', file);
      await updateProfile({ avatar_url: uploaded.path });
      if (uploaded.signed_url) {
        setSignedAvatarUrl(uploaded.signed_url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload profile picture.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border border-sky-200 bg-sky-50 text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300">
        {signedAvatarUrl ? (
          <img
            src={signedAvatarUrl}
            alt={`${profile?.full_name || 'User'} avatar`}
            className="h-full w-full object-cover"
          />
        ) : (
          <User className="h-9 w-9" />
        )}
      </div>

      <div className="space-y-1.5">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-[#0F294A] transition hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200 dark:hover:bg-slate-700">
          {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
          <span>{uploading ? 'Uploading...' : 'Upload Profile Picture'}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void handleFileChange(e)}
            disabled={uploading}
            className="hidden"
          />
        </label>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Stored privately in <code className="font-mono">profile-avatars</code> (PNG/JPEG/WEBP, max 5 MB).
        </p>
        {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </div>
  );
}
