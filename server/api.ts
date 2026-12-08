// Vercel function entry: every /api/* request arrives here (see build/vercel.mjs). The data lives in
// the Postgres database named by the DATABASE_URL environment variable. Sign-in codes are emailed by
// the Google Apps Script relay (MAIL_RELAY_URL and MAIL_RELAY_SECRET), or by Brevo (BREVO_API_KEY)
// when both relay settings are missing: see chooseMailer in mailer.ts. All of them are set in
// Vercel's project settings only, and none is ever logged or sent to the browser.

import { createEmailAuth } from './emailAuth';
import { createHandler } from './handler';
import { chooseMailer } from './mailer';
import { createPostgresStores } from './store';

const stores = createPostgresStores();
const email = chooseMailer({
  MAIL_RELAY_URL: process.env.MAIL_RELAY_URL,
  MAIL_RELAY_SECRET: process.env.MAIL_RELAY_SECRET,
  BREVO_API_KEY: process.env.BREVO_API_KEY,
});
const now = () => new Date();
const log = (line: string) => console.error(line);

export default createHandler({
  store: stores.state,
  now,
  log,
  emailAuth: createEmailAuth({ store: stores.auth, mailer: email.mailer, now, log, secret: email.secret }),
});
