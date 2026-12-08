import { useState, type ChangeEvent, type FormEvent } from 'react';
import { CheckCircle2, FolderPlus, Loader2, Paperclip, Plus, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { PortalLayout } from '../components/PortalLayout';
import { useAuth } from '../contexts/AuthContext';
import { createProject, uploadPrivateFile } from '../services/api';
import type { ProjectVisibility, RequirementPriority } from '../types/portal';
import { PROJECT_CATEGORIES, validateProjectFields } from '../utils/validation';

interface DraftRequirement {
  requirement_title: string;
  requirement_description: string;
  priority: RequirementPriority;
}

export function ClientCreateProjectPage() {
  const { session } = useAuth();
  const navigate = useNavigate();

  const [projectTitle, setProjectTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(PROJECT_CATEGORIES[0]);
  const [budgetMin, setBudgetMin] = useState('');
  const [budgetMax, setBudgetMax] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [deadline, setDeadline] = useState('');
  const [visibility, setVisibility] = useState<ProjectVisibility>('private');
  const [requirements, setRequirements] = useState<DraftRequirement[]>([]);
  const [files, setFiles] = useState<File[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  const addRequirementRow = () => {
    setRequirements((prev) => [
      ...prev,
      { requirement_title: '', requirement_description: '', priority: 'medium' },
    ]);
  };

  const removeRequirementRow = (idx: number) => {
    setRequirements((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleFilesSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selected.length) return;
    setFiles((prev) => [...prev, ...selected]);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session?.access_token) return;
    setError(null);

    const validationError = validateProjectFields({
      title: projectTitle,
      description,
      budgetMin,
      budgetMax,
      currency,
    });
    if (validationError) {
      setError(validationError);
      return;
    }

    const validRequirements = requirements
      .filter((r) => r.requirement_title.trim() || r.requirement_description.trim())
      .map((r) => ({
        requirement_title: r.requirement_title.trim(),
        requirement_description: r.requirement_description.trim(),
        priority: r.priority,
      }));

    for (const req of validRequirements) {
      if (req.requirement_title.length < 2 || req.requirement_description.length < 1) {
        setError('Each added requirement needs a title (min 2 chars) and description.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const created = await createProject(session.access_token, {
        project_title: projectTitle.trim(),
        description: description.trim(),
        category,
        budget_min: budgetMin.trim() ? Number(budgetMin) : null,
        budget_max: budgetMax.trim() ? Number(budgetMax) : null,
        currency: currency.trim().toUpperCase(),
        deadline: deadline.trim() || null,
        visibility,
        initial_requirements: validRequirements,
      });

      for (const file of files) {
        await uploadPrivateFile(session.access_token, 'project-attachments', file, created.id);
      }

      setCreatedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  if (createdId) {
    return (
      <PortalLayout
        portalRole="client"
        title="Project Created"
        subtitle="Your project has been saved to Supabase under your authenticated client account."
      >
        <section className="rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-sm dark:border-emerald-900/60 dark:bg-[#0F1E36]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-xl font-bold text-[#0B1F3A] dark:text-white">{projectTitle}</h2>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
            Your project brief, initial requirements, and any attachments are securely stored.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate(`/client/projects/${createdId}`)}
              className="rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-5 py-2.5 text-xs font-semibold text-white"
            >
              Open Project Workspace
            </button>
            <Link
              to="/client/projects"
              className="rounded-xl border border-sky-200 bg-sky-50 px-5 py-2.5 text-xs font-semibold text-[#0F294A] dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
            >
              View My Projects
            </Link>
          </div>
        </section>
      </PortalLayout>
    );
  }

  return (
    <PortalLayout
      portalRole="client"
      title="Create Project"
      subtitle="Define your project scope, budget, deadline, visibility, and initial attachments."
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-6 rounded-3xl border border-sky-200/80 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-[#0F1E36]"
        noValidate
      >
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            {error}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="proj-title" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Project Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="proj-title"
              type="text"
              required
              value={projectTitle}
              onChange={(e) => setProjectTitle(e.target.value)}
              placeholder="e.g., E-Commerce Analytics Portal Redesign"
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="proj-desc" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Project Description <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="proj-desc"
              rows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the deliverables, target users, and success criteria (min 10 characters)"
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="proj-category" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Category
            </label>
            <select
              id="proj-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            >
              {PROJECT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="proj-visibility" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Visibility
            </label>
            <select
              id="proj-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as ProjectVisibility)}
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            >
              <option value="private">Private (Only you & accepted collaborators)</option>
              <option value="invited">Invited (Visible to invited freelancers)</option>
              <option value="public">Public (Discoverable in Freelancer Explore)</option>
            </select>
          </div>

          <div>
            <label htmlFor="proj-budget-min" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Minimum Budget
            </label>
            <input
              id="proj-budget-min"
              type="number"
              min="0"
              step="any"
              value={budgetMin}
              onChange={(e) => setBudgetMin(e.target.value)}
              placeholder="1500"
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="proj-budget-max" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Maximum Budget
            </label>
            <input
              id="proj-budget-max"
              type="number"
              min="0"
              step="any"
              value={budgetMax}
              onChange={(e) => setBudgetMax(e.target.value)}
              placeholder="3500"
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>

          <div>
            <label htmlFor="proj-currency" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Currency (ISO)
            </label>
            <select
              id="proj-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            >
              <option value="USD">USD ($)</option>
              <option value="INR">INR (₹)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </div>

          <div>
            <label htmlFor="proj-deadline" className="block text-xs font-semibold text-[#0B1F3A] dark:text-slate-200">
              Target Deadline
            </label>
            <input
              id="proj-deadline"
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-sky-200 bg-sky-50/30 px-3.5 py-2.5 text-sm text-[#0B1F3A] outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-white"
            />
          </div>
        </div>

        {/* Initial Requirements (project_requirements) */}
        <div className="space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                Initial Project Requirements (Optional)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saved directly to <code className="font-mono">project_requirements</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={addRequirementRow}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200"
            >
              <Plus className="h-3.5 w-3.5" /> Add Requirement
            </button>
          </div>

          {requirements.map((req, idx) => (
            <div
              key={idx}
              className="grid gap-3 rounded-2xl border border-slate-200 bg-sky-50/30 p-4 sm:grid-cols-6 dark:border-slate-700 dark:bg-slate-900/40"
            >
              <input
                type="text"
                value={req.requirement_title}
                onChange={(e) =>
                  setRequirements((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, requirement_title: e.target.value } : item)),
                  )
                }
                placeholder="Requirement title"
                className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs text-[#0B1F3A] outline-none sm:col-span-3 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
              <select
                value={req.priority}
                onChange={(e) =>
                  setRequirements((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, priority: e.target.value as RequirementPriority } : item,
                    ),
                  )
                }
                className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs text-[#0B1F3A] outline-none sm:col-span-2 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
                <option value="critical">Critical</option>
              </select>
              <button
                type="button"
                onClick={() => removeRequirementRow(idx)}
                aria-label="Remove requirement"
                className="inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <textarea
                rows={2}
                value={req.requirement_description}
                onChange={(e) =>
                  setRequirements((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, requirement_description: e.target.value } : item,
                    ),
                  )
                }
                placeholder="Requirement details..."
                className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs text-[#0B1F3A] outline-none sm:col-span-6 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          ))}
        </div>

        {/* Attachments (project-attachments private bucket) */}
        <div className="space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                Project Attachments (Private Bucket)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Uploaded securely to <code className="font-mono">project-attachments</code> (max 25 MB per file).
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F294A] hover:bg-sky-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-200">
              <Paperclip className="h-3.5 w-3.5" />
              Attach Files
              <input type="file" multiple onChange={handleFilesSelected} className="hidden" />
            </label>
          </div>

          {files.length > 0 && (
            <ul className="space-y-2">
              {files.map((file, idx) => (
                <li
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-sky-50/30 px-3.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900/40"
                >
                  <span className="truncate font-medium text-[#0B1F3A] dark:text-slate-200">{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="ml-3 text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <Link
            to="/client/projects"
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F294A] via-blue-600 to-violet-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
            {submitting ? 'Creating Project...' : 'Create Project'}
          </button>
        </div>
      </form>
    </PortalLayout>
  );
}
