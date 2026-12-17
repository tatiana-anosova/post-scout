// Centralized, lazy access to environment variables.
// IMPORTANT: never read env vars at module top level — `next build` imports
// route files without the runtime environment present.

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  get telegramBotToken() {
    return required('TELEGRAM_BOT_TOKEN');
  },
  get webhookSecret() {
    return required('TELEGRAM_WEBHOOK_SECRET');
  },
  get allowedUserId(): number {
    const raw = required('TELEGRAM_ALLOWED_USER_ID');
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('TELEGRAM_ALLOWED_USER_ID must be a positive integer');
    }
    return id;
  },
  get supabaseUrl() {
    return required('SUPABASE_URL');
  },
  get supabaseServiceRoleKey() {
    return required('SUPABASE_SERVICE_ROLE_KEY');
  },
  get openaiApiKey() {
    return required('OPENAI_API_KEY');
  },
  get openaiModel() {
    return process.env.OPENAI_MODEL ?? 'gpt-4.1-mini';
  },
};
