import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Protect the route by checking x-cron-secret header against process.env.CRON_SECRET
  const cronSecretHeader = req.headers['x-cron-secret'];
  const cronSecretEnv = process.env.CRON_SECRET;

  if (cronSecretEnv && cronSecretHeader !== cronSecretEnv) {
    return res.status(401).json({ error: 'Unauthorized: Invalid cron secret header' });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return res.status(500).json({ error: 'Supabase environment variables are missing' });
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false },
    });

    const { data, error } = await supabase
      .from('health_check')
      .select('id')
      .limit(1);

    if (error) {
      throw error;
    }

    return res.status(200).json({
      success: true,
      message: 'Keep-alive ping successful',
      data,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Keep-alive error:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Internal server error during keep-alive',
    });
  }
}
