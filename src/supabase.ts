import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(url && key);
// Without settings the app only shows its setup screen; the placeholder client
// is never called, but keeps the type non-null everywhere else.
export const supabase = createClient(url || 'http://localhost', key || 'not-configured');
