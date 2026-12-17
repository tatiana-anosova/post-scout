-- post-scout: initial schema for the Telegram writing-assistant milestone.
-- Run in the Supabase SQL editor or via `supabase db push`.

create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  telegram_user_id bigint not null,
  chat_id bigint not null,
  text text not null,
  status text not null default 'active' check (status in ('active', 'completed', 'skipped')),
  -- incremented each time drafts are regenerated after feedback
  generation integer not null default 1,
  -- true while the bot waits for the user's free-form rewrite feedback
  pending_feedback boolean not null default false,
  -- Telegram message_id of the message that shows the current drafts + buttons
  drafts_message_id bigint,
  selected_draft_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.drafts (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.topics (id) on delete cascade,
  generation integer not null,
  position smallint not null check (position between 1 and 3),
  text text not null,
  selected boolean not null default false,
  created_at timestamptz not null default now(),
  unique (topic_id, generation, position)
);

alter table public.topics
  add constraint topics_selected_draft_id_fkey
  foreign key (selected_draft_id) references public.drafts (id);

create table if not exists public.revisions (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.topics (id) on delete cascade,
  from_generation integer not null,
  to_generation integer not null,
  feedback text not null,
  created_at timestamptz not null default now()
);

-- webhook idempotency: one row per processed Telegram update_id
create table if not exists public.telegram_updates (
  update_id bigint primary key,
  processed_at timestamptz not null default now()
);

-- at most one active topic per user; enforced at the database level so a
-- racing second message cannot create two open topics
create unique index if not exists topics_one_active_per_user
  on public.topics (telegram_user_id) where status = 'active';

create index if not exists drafts_topic_lookup on public.drafts (topic_id, generation);
create index if not exists revisions_topic_id on public.revisions (topic_id);

-- single-user bot: all access happens through the service role server-side,
-- so leave RLS enabled with no public policies.
alter table public.topics enable row level security;
alter table public.drafts enable row level security;
alter table public.revisions enable row level security;
alter table public.telegram_updates enable row level security;
