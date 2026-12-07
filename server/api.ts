// Vercel function entry: every /api/* request arrives here (see build/vercel.mjs). The data lives in
// the Postgres database named by the DATABASE_URL environment variable. Sign-in codes are emailed
// through Brevo with the key in the BREVO_API_KEY environment variable. Both are set in Vercel's
// project settings only, and neither is ever logged or sent to the browser.

import { createEmailAuth } from './emailAuth';
import { createHandler } from './handler';
import { createBrevoMailer } from './mailer';
import { createPostgresStores } from './store';

const stores = createPostgresStores();
const brevoKey = process.env.BREVO_API_KEY ?? '';
const now = () => new Date();
const log = (line: string) => console.error(line);

export default createHandler({
  store: stores.state,
  now,
  log,
  emailAuth: createEmailAuth({ store: stores.auth, mailer: createBrevoMailer(brevoKey), now, log, secret: brevoKey }),
});
