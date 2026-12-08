export const env = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'http://localhost:8000',
  appName: (import.meta.env.VITE_APP_NAME as string | undefined)?.trim() || 'TwinBridge AI',
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '',
  supabasePublishableKey: (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '',
} as const;
