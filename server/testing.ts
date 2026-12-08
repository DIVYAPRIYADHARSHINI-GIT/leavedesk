// What the local shared-demo browser check (scripts/shared-demo.mjs) needs from the server: the real
// API handler, the work-email gate, the in-memory stores and a mailer that keeps the codes instead
// of sending them. Bundled on the fly for that check; not part of the deployment.

import type { CodeEmail, Mailer } from './mailer';

export { createEmailAuth } from './emailAuth';
export { createHandler } from './handler';
export { MailerError } from './mailer';
export { createMemoryAuthStore, createMemoryStore } from './memoryStore';
export { DatabaseUnavailableError } from './state';

/** A mailer that sends nothing and keeps each email, so a check can read the code. */
export function createCapturingMailer(): Mailer & { sent: CodeEmail[]; last(to: string): CodeEmail | undefined } {
  const sent: CodeEmail[] = [];
  return {
    configured: true,
    // Shown as "email":"capture" by /api/health in the local checks.
    service: 'capture',
    sent,
    async send(email) {
      sent.push({ ...email });
    },
    last: (to) => [...sent].reverse().find((email) => email.to === to.trim().toLowerCase()),
  };
}
