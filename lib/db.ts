import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env';

export interface Topic {
  id: string;
  telegram_user_id: number;
  chat_id: number;
  text: string;
  status: 'active' | 'completed' | 'skipped';
  generation: number;
  pending_feedback: boolean;
  drafts_message_id: number | null;
  selected_draft_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Draft {
  id: string;
  topic_id: string;
  generation: number;
  position: number;
  text: string;
  selected: boolean;
  created_at: string;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!client) {
    // service role key — server-side only, bypasses RLS intentionally
    client = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}
