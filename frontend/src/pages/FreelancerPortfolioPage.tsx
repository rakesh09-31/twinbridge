import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import {
  createFreelancerPortfolioItem,
  deleteFreelancerPortfolioItem,
  fetchFreelancerPortfolio,
  updateFreelancerPortfolioItem,
  uploadPrivateFile,
} from '../services/api';
import type { PortfolioItem } from '../types/portal';
import { isValidHttpUrl, PROJECT_CATEGORIES } from '../utils/validation';

export function FreelancerPortfolioPage() {
  const { session } = useAuth();
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(PROJECT_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [projectUrl, setProjectUrl] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPortfolio = useCallback(async () => {
    if (!session?.access_token) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchFreelancerPortfolio(session.access_token);
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load portfolio entries.');
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setCategory(PROJECT_CATEGORIES[0]);
    setDescription('');
    setProjectUrl('');
    setSkillsText('');
    setMediaFile(null);
  };

  const startEdit = (item: PortfolioItem) => {
    setEditingId(item.id);
    setTitle(item.title);
    setCategory(item.category);
    setDescription(item.description);
    setProjectUrl(item.project_url || '');
    setSkillsText((item.skills_used || []).join(', '));
    setMediaFile(null);
    setSuccess(null);
    setError(null);
  };

  const handleFilePick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    setError(null);
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setError('Allowed portfolio files: PNG, JPEG, WEBP, MP4, or PDF.');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      setError('Portfolio file must be 50 MB or smaller.');
      return;
    }
    setMediaFile(file);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token) return;
    setError(null);
    setSuccess(null);

    if (title.trim().length < 2) {
      setError('Portfolio entry title must be at least 2 characters.');
      return;
    }
    if (projectUrl.trim() && !isValidHttpUrl(projectUrl)) {
      setError('Project URL must start with http:// or https://.');
      return;
    }

    setSaving(true);
    try {
      let mediaPath: string | undefined;
      let mediaMime: string | undefined;
      if (mediaFile) {
        const uploaded = await uploadPrivateFile(session.access_token, 'portfolio-media', mediaFile);
        mediaPath = uploaded.path;
        mediaMime = uploaded.content_type;
      }

      const skillsUsed = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (editingId) {
        const updated = await updateFreelancerPortfolioItem(session.access_token, editingId, {
          title: title.trim(),
          description: description.trim(),
          category,
          project_url: projectUrl.trim() || null,
          skills_used: skillsUsed,
          ...(mediaPath ? { media_path: mediaPath, media_mime_type: mediaMime } : {}),
        });
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
        setSuccess('Portfolio item updated cleanly.');
      } else {
        const created = await createFreelancerPortfolioItem(session.access_token, {
          title: title.trim(),
          description: description.trim(),
          category,
          project_url: projectUrl.trim() || null,
          skills_used: skillsUsed,
          media_path: mediaPath ?? null,
          media_mime_type: mediaMime ?? null,
        });
        setItems((prev) => [created, ...prev]);
        setSuccess('Portfolio item added to your private showcase.');
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save portfolio item.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: PortfolioItem) => {
    if (!session?.access_token) return;
    if (!window.confirm(`Delete portfolio item "${item.title}"?`)) return;
    setError(null);
    try {
      await deleteFreelancerPortfolioItem(session.access_token, item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete portfolio item.');
    }
  };

  return (
    <PortalLayout
      portalRole="freelancer"
      title="Portfolio Management"
      subtitle="Add portfolio entries and upload media to your private portfolio-media Supabase Storage bucket."
    >
      <div className="grid gap-6 lg:grid-cols-5">
        {/* Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4 rounded-2xl border border-sky-200/80 bg-white p-6 shadow-sm lg:col-span-2 dark:border-slate-800 dark:bg-[#0F1E36]"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0B1F3A] dark:text-white">
              {editingId ? 'Edit Portfolio Entry' : 'Add Portfolio Entry'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-semibold text-slate-500 hover:underline dark:text-slate-300"
              >
                Cancel Edit
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              {success}
            </div>
          )}

          <div>
            <label htmlFor="port-title" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="port-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., SaaS Revenue Dashboard"
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="port-cat" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Category
            </label>
            <select
              id="port-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            >
              {PROJECT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="port-desc" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Description
            </label>
            <textarea
              id="port-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain the problem solved, architecture, and outcomes"
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="port-url" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              External Project URL (Optional)
            </label>
            <input
              id="port-url"
              type="url"
              value={projectUrl}
              onChange={(e) => setProjectUrl(e.target.value)}
              placeholder="https://github.com/..."
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="port-skills" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Skills Used (comma-separated)
            </label>
            <input
              id="port-skills"
              type="text"
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              placeholder="React, FastAPI, PostgreSQL"
              className="mt-1 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3 py-2 text-xs text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-sky-300 bg-sky-50/50 px-3 py-2.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-900/60 dark:text-sky-200">
              <Upload className="h-3.5 w-3.5" />
              <span>{mediaFile ? mediaFile.name : 'Upload Media (PNG/JPEG/WEBP/MP4/PDF)'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,application/pdf"
                onChange={handleFilePick}
                className="hidden"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Portfolio Item'}
          </button>
        </form>

        {/* Portfolio List */}
        <section className="space-y-4 lg:col-span-3">
          {loading ? (
            <div className="flex items-center justify-center rounded-2xl border border-sky-200/80 bg-white py-14 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0F1E36]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading portfolio...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-sky-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0F1E36]">
              <Layers className="mx-auto h-8 w-8 text-violet-500" />
              <p className="mt-3 text-sm font-semibold text-[#0B1F3A] dark:text-white">No portfolio entries yet</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create your first case study or upload work samples on the left.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {items.map((item) => {
                const isImage = item.media_mime_type?.startsWith('image/');
                return (
                  <article
                    key={item.id}
                    className="flex flex-col justify-between overflow-hidden rounded-2xl border border-sky-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0F1E36]"
                  >
                    {item.signed_media_url && isImage ? (
                      <img
                        src={item.signed_media_url}
                        alt={item.title}
                        className="h-40 w-full object-cover"
                      />
                    ) : item.signed_media_url ? (
                      <div className="flex h-28 items-center justify-center bg-sky-50/70 dark:bg-slate-900">
                        <a
                          href={item.signed_media_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 shadow-sm hover:underline dark:bg-slate-800 dark:text-sky-300"
                        >
                          <FileText className="h-3.5 w-3.5" /> Open Signed Attachment
                        </a>
                      </div>
                    ) : null}

                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div>
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                          {item.category}
                        </span>
                        <h3 className="mt-2 text-sm font-bold text-[#0B1F3A] dark:text-white">{item.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {item.description || 'No description provided.'}
                        </p>

                        {item.skills_used.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {item.skills_used.map((sk) => (
                              <span
                                key={sk}
                                className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-[#0F294A] dark:bg-slate-800 dark:text-sky-200"
                              >
                                {sk}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                        <div className="flex items-center gap-3">
                          {item.project_url && (
                            <a
                              href={item.project_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline dark:text-sky-300"
                            >
                              Link <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 px-2.5 py-1 text-xs font-medium text-[#0F294A] hover:bg-sky-50 dark:border-slate-700 dark:text-sky-200"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
}
