// All topic/draft persistence goes through these functions. Mutations that
// can be triggered by stale Telegram buttons or retried updates use
// conditional UPDATEs (status + generation predicates) so an outdated click
// is a safe no-op rather than corrupting newer state.

import { getSupabase, type Draft, type Topic } from './db';
import type { DraftTexts } from './drafts';

export async function claimUpdate(updateId: number): Promise<'new' | 'duplicate'> {
  const { error } = await getSupabase()
    .from('telegram_updates')
    .insert({ update_id: updateId });
  if (!error) return 'new';
  if (error.code === '23505') return 'duplicate';
  throw new Error(`claimUpdate failed: ${error.message}`);
}

export async function getActiveTopic(userId: number): Promise<Topic | null> {
  const { data, error } = await getSupabase()
    .from('topics')
    .select('*')
    .eq('telegram_user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw new Error(`getActiveTopic failed: ${error.message}`);
  return data;
}

export async function getTopic(topicId: string): Promise<Topic | null> {
  const { data, error } = await getSupabase()
    .from('topics')
    .select('*')
    .eq('id', topicId)
    .maybeSingle();
  if (error) throw new Error(`getTopic failed: ${error.message}`);
  return data;
}

export async function createTopic(userId: number, chatId: number, text: string): Promise<Topic> {
  const { data, error } = await getSupabase()
    .from('topics')
    .insert({ telegram_user_id: userId, chat_id: chatId, text })
    .select('*')
    .single();
  if (error) throw new Error(`createTopic failed: ${error.message}`);
  return data;
}

export async function deleteTopic(topicId: string): Promise<void> {
  await getSupabase().from('topics').delete().eq('id', topicId);
}

export async function setDraftsMessageId(topicId: string, messageId: number): Promise<void> {
  await getSupabase()
    .from('topics')
    .update({ drafts_message_id: messageId })
    .eq('id', topicId);
}

export async function insertDrafts(
  topicId: string,
  generation: number,
  texts: DraftTexts,
): Promise<Draft[]> {
  const rows = texts.map((text, i) => ({
    topic_id: topicId,
    generation,
    position: i + 1,
    text,
  }));
  const { data, error } = await getSupabase()
    .from('drafts')
    .upsert(rows, { onConflict: 'topic_id,generation,position' })
    .select('*')
    .order('position');
  if (error) throw new Error(`insertDrafts failed: ${error.message}`);
  return data;
}

export async function getDrafts(topicId: string, generation: number): Promise<Draft[]> {
  const { data, error } = await getSupabase()
    .from('drafts')
    .select('*')
    .eq('topic_id', topicId)
    .eq('generation', generation)
    .order('position');
  if (error) throw new Error(`getDrafts failed: ${error.message}`);
  return data ?? [];
}

// Atomically marks the topic as waiting for feedback. Returns false when the
// click was stale (wrong generation / topic no longer active / already
// pending) so the caller can answer "outdated" instead of re-arming state.
export async function armFeedback(topicId: string, generation: number): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from('topics')
    .update({ pending_feedback: true, updated_at: new Date().toISOString() })
    .eq('id', topicId)
    .eq('status', 'active')
    .eq('generation', generation)
    .eq('pending_feedback', false)
    .select('id');
  if (error) throw new Error(`armFeedback failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

// Consumes the pending-feedback flag exactly once. Two feedback messages
// arriving together cannot both trigger a regeneration.
export async function consumeFeedback(topicId: string): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from('topics')
    .update({ pending_feedback: false, updated_at: new Date().toISOString() })
    .eq('id', topicId)
    .eq('status', 'active')
    .eq('pending_feedback', true)
    .select('id');
  if (error) throw new Error(`consumeFeedback failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

// Writes the new generation: revision row + draft rows + generation bump.
export async function commitRevision(
  topic: Topic,
  feedback: string,
  newTexts: DraftTexts,
): Promise<number> {
  const supabase = getSupabase();
  const nextGeneration = topic.generation + 1;
  const { error: revError } = await supabase.from('revisions').insert({
    topic_id: topic.id,
    from_generation: topic.generation,
    to_generation: nextGeneration,
    feedback,
  });
  if (revError) throw new Error(`commitRevision (revisions) failed: ${revError.message}`);
  await insertDrafts(topic.id, nextGeneration, newTexts);
  const { data, error } = await supabase
    .from('topics')
    .update({ generation: nextGeneration, updated_at: new Date().toISOString() })
    .eq('id', topic.id)
    .eq('status', 'active')
    .eq('generation', topic.generation)
    .select('id');
  if (error) throw new Error(`commitRevision (topics) failed: ${error.message}`);
  // the topic was completed/skipped while we were generating — leave the
  // orphaned gen+1 drafts unreachable and abort before touching Telegram
  if (!data || data.length === 0) throw new Error('topic is no longer active');
  return nextGeneration;
}

// Marks the topic completed with the chosen draft — only if it is still
// active at the expected generation. Returns the chosen draft on success.
export async function selectDraft(
  topicId: string,
  generation: number,
  position: number,
): Promise<Draft | null> {
  const supabase = getSupabase();
  const { data: drafts, error: dErr } = await supabase
    .from('drafts')
    .select('*')
    .eq('topic_id', topicId)
    .eq('generation', generation)
    .eq('position', position)
    .limit(1);
  if (dErr) throw new Error(`selectDraft lookup failed: ${dErr.message}`);
  const draft = drafts?.[0];
  if (!draft) return null;

  const { data, error } = await supabase
    .from('topics')
    .update({
      status: 'completed',
      selected_draft_id: draft.id,
      pending_feedback: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', topicId)
    .eq('status', 'active')
    .eq('generation', generation)
    .select('id');
  if (error) throw new Error(`selectDraft update failed: ${error.message}`);
  if (!data || data.length === 0) return null;

  await supabase.from('drafts').update({ selected: true }).eq('id', draft.id);
  return draft;
}

export async function skipTopic(topicId: string, generation: number): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from('topics')
    .update({
      status: 'skipped',
      pending_feedback: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', topicId)
    .eq('status', 'active')
    .eq('generation', generation)
    .select('id');
  if (error) throw new Error(`skipTopic failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}
