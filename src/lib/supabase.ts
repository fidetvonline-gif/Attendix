import { createClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/"/g, '');
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').replace(/"/g, '');

if (!supabaseUrl || supabaseUrl === 'YOUR_SUPABASE_URL' || supabaseUrl.includes('placeholder')) {
  console.error('CRITICAL: VITE_SUPABASE_URL is missing or invalid. If you are on Netlify, please add this variable in Site Settings > Environment variables.');
}

if (!supabaseAnonKey || supabaseAnonKey === 'YOUR_SUPABASE_ANON_KEY' || supabaseAnonKey === 'placeholder-key') {
  console.error('CRITICAL: VITE_SUPABASE_ANON_KEY is missing or invalid. If you are on Netlify, please add this variable in Site Settings > Environment variables.');
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key'
);
