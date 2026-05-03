import { createClient } from '@supabase/supabase-js';

const getEnv = (key: string) => {
  const val = import.meta.env[key] || process.env[key] || '';
  return val === 'undefined' ? '' : val.replace(/"/g, '');
};

const supabaseUrl = getEnv('VITE_SUPABASE_URL');
const supabaseAnonKey = getEnv('VITE_SUPABASE_ANON_KEY');

if (!supabaseUrl || !supabaseUrl.startsWith('http')) {
  console.error('CRITICAL: VITE_SUPABASE_URL is missing or invalid. Please add it to your environment variables.');
}

if (!supabaseAnonKey || supabaseAnonKey.length < 20) {
  console.error('CRITICAL: VITE_SUPABASE_ANON_KEY is missing or invalid. Please add it to your environment variables.');
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key'
);
