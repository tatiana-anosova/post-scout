# post-scout

Personal writing assistant. This milestone: a single-user Telegram bot that
turns a topic or rough thought into three draft Threads posts in your voice.
You pick one, ask for a rewrite with free-form feedback, or skip the topic.

News discovery, scheduled messages, Threads publishing and a web dashboard are
deliberately out of scope for now.

## Stack

- Next.js App Router + TypeScript — backend is a Route Handler at
  `POST /api/telegram`.
- Supabase Postgres — topics, drafts, revision feedback, webhook dedupe
  (`supabase/migrations/0001_init.sql`).
- Telegram Bot API — inline-keyboard UX, all secrets server-side.
- OpenAI — draft generation; the model is set via `OPENAI_MODEL`.

## Setup

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run the contents of
   `supabase/migrations/0001_init.sql` (or use `supabase db push` if you work
   with the Supabase CLI).
3. Copy the project URL and the **service_role** key from
   *Project Settings → API* into `.env`. The service key is required because
   RLS has no public policies — it must never be exposed to a client.

### 2. Telegram bot

1. Talk to [@BotFather](https://t.me/BotFather) → `/newbot`, copy the token
   into `TELEGRAM_BOT_TOKEN`.
2. Find your numeric user id via [@userinfobot](https://t.me/userinfobot) and
   set `TELEGRAM_ALLOWED_USER_ID`. Messages and button clicks from anyone
   else are ignored.
3. Generate a random string for `TELEGRAM_WEBHOOK_SECRET`
   (e.g. `openssl rand -hex 32`).

### 3. Environment

```sh
cp .env.example .env
# fill in all values
npm install
```

### 4. Run and register the webhook

The bot needs a public HTTPS URL. For local development use a tunnel:

```sh
npm run dev                       # http://localhost:3000
ngrok http 3000                   # or cloudflared / tailscale funnel
```

Then register the webhook (once per URL change):

```sh
curl -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -d "url=https://<your-host>/api/telegram" \
  -d "secret_token=$TELEGRAM_WEBHOOK_SECRET"
```

Check registration: `getWebhookInfo`. Remove it with `deleteWebhook`.

## Try the flow

1. Send `/start` — the bot explains how it works (it chats in Russian).
2. Send any topic or rough thought as plain text.
3. You get three numbered drafts with buttons:
   `[Выбрать 1] [Выбрать 2] [Выбрать 3]` / `[Переписать] [Пропустить тему]`.
4. **Выбрать N** → the bot saves that draft and sends it back as a
   standalone, easy-to-copy message. Topic is completed.
5. **Переписать** → reply with feedback, e.g. "The second one is good, but
   remove the last question". Referenced drafts are revised, the rest are
   preserved verbatim; the drafts message is updated in place.
6. **Пропустить тему** → topic closes; send a new one whenever.

## Writing style

`prompts/writing-style.md` is injected into the OpenAI system prompt on every
generation. Edit it freely — changes apply immediately. It also controls the
output language (Russian by default; one line to change). Add 5–15 of your
real Telegram posts in the marked section so drafts match your voice.

The generator is instructed to never invent personal stories or details you
didn't provide, and rewrites preserve the meaning of your original thought.

## Reliability notes

- Every Telegram `update_id` is recorded in `telegram_updates`; webhook
  retries are acknowledged but skipped.
- Buttons encode `topicId + generation`; mutations are conditional updates on
  `status='active' AND generation=N`, so old keyboards and double taps cannot
  overwrite newer drafts or a finished topic.
- One active topic per user is enforced by a partial unique index.
- Webhook responds 200 immediately; real work runs via `after()`.

## Development

```sh
npm run dev     # start dev server
npm run build   # production build
npm run test    # vitest unit tests
npm run lint    # eslint
```
