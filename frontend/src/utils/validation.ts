import type { UserProfile, UserRole } from '../types/auth';

export const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+49', label: 'Germany (+49)' },
] as const;

export const FREELANCER_PRIMARY_SKILLS = [
  'Full-Stack Developer',
  'Frontend Developer',
  'Backend Developer',
  'Video Editor',
  'UI/UX Designer',
  'Content Creator',
  'AI / ML Engineer',
  'Mobile App Developer',
  'Digital Marketer',
  'Other',
] as const;

export const PROJECT_CATEGORIES = [
  'Web Development',
  'Mobile App',
  'UI/UX Design',
  'AI & Automation',
  'Video Production',
  'Content & Branding',
  'Data & Analytics',
  'General',
] as const;

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return /^[a-z0-9][a-z0-9_]{2,29}$/.test(normalizeUsername(username));
}

export function formatE164Phone(countryCode: string, localNumber: string): string {
  const digits = localNumber.replace(/[^\d]/g, '');
  const cleanCode = countryCode.startsWith('+') ? countryCode : `+${countryCode}`;
  return `${cleanCode}${digits}`;
}

export function isValidE164Phone(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone.trim());
}

export function isValidHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateProjectFields(input: {
  title: string;
  description: string;
  budgetMin?: string;
  budgetMax?: string;
  currency: string;
}): string | null {
  if (input.title.trim().length < 3) {
    return 'Project title must be at least 3 characters.';
  }
  if (input.description.trim().length < 10) {
    return 'Project description must be at least 10 characters.';
  }
  if (input.currency.trim().length !== 3) {
    return 'Currency must be a 3-letter ISO code (e.g., USD, INR).';
  }
  const minVal = input.budgetMin?.trim() ? Number(input.budgetMin) : null;
  const maxVal = input.budgetMax?.trim() ? Number(input.budgetMax) : null;
  if (minVal !== null && (Number.isNaN(minVal) || minVal < 0)) {
    return 'Minimum budget must be a non-negative number.';
  }
  if (maxVal !== null && (Number.isNaN(maxVal) || maxVal < 0)) {
    return 'Maximum budget must be a non-negative number.';
  }
  if (minVal !== null && maxVal !== null && maxVal < minVal) {
    return 'Maximum budget must be greater than or equal to minimum budget.';
  }
  return null;
}

export interface PasswordStrength {
  score: number; // 0-4
  label: 'Too weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  barColor: string;
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  const checks = {
    minLength: password.length >= 8,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };

  const passedCount = Object.values(checks).filter(Boolean).length;
  if (!password) {
    return { score: 0, label: 'Too weak', barColor: 'bg-slate-200 dark:bg-slate-700', checks };
  }
  if (!checks.minLength || passedCount <= 2) {
    return { score: 1, label: 'Weak', barColor: 'bg-rose-500', checks };
  }
  if (passedCount === 3) {
    return { score: 2, label: 'Fair', barColor: 'bg-amber-500', checks };
  }
  if (passedCount === 4) {
    return { score: 3, label: 'Good', barColor: 'bg-blue-500', checks };
  }
  return { score: 4, label: 'Strong', barColor: 'bg-emerald-500', checks };
}

export function calculateProfileCompletion(
  profile: UserProfile | null,
  emailVerified: boolean,
  role: UserRole | null,
): number {
  if (!profile) return 0;
  const checks = [
    Boolean(profile.full_name && profile.full_name.trim().length >= 2),
    Boolean(profile.username && profile.username.trim()),
    Boolean(emailVerified || profile.email_verified || (profile.email && profile.email.trim())),
    Boolean(profile.mobile_number && profile.mobile_number.trim()),
    Boolean(profile.bio && profile.bio.trim()),
  ];
  if (role === 'freelancer') {
    checks.push(Boolean(profile.primary_skill && profile.primary_skill.trim()));
  }
  const done = checks.filter(Boolean).length;
  return Math.round((done / checks.length) * 100);
}
