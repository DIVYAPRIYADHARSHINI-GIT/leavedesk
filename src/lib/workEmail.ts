// Work-email rules for the shared demo's sign-in codes. The sign-in form and the API (server/) both use
// this file, so they can't disagree.
//
// A "work email" is any well-formed address that isn't at a common personal or throwaway mailbox
// provider. There is no list of allowed companies, and the domain is not looked up, so a typo in the
// domain shows up as an email that never arrives.

export type EmailProblem = 'empty' | 'format' | 'personal';

export type EmailCheck = { ok: true; email: string } | { ok: false; problem: EmailProblem; message: string };

export const EMAIL_MESSAGES: Record<EmailProblem, string> = {
  empty: 'Enter your work email.',
  format: 'Enter a full email address, like name@company.com.',
  personal: 'Use your work email. Personal addresses such as Gmail, Outlook.com or Yahoo can’t get a code.',
};

/** Personal and throwaway mailbox providers, by exact domain. */
const PERSONAL_DOMAINS = new Set([
  // Large providers (their country domains, such as yahoo.co.in, are matched by PERSONAL_BRANDS)
  'aim.com',
  'live.com',
  'live.in',
  'live.co.uk',
  'live.ca',
  'live.com.au',
  'msn.com',
  'passport.com',
  'windowslive.com',
  'me.com',
  'mac.com',
  'proton.me',
  'pm.me',
  'mail.com',
  'email.com',
  'usa.com',
  'myself.com',
  'zoho.com',
  'zoho.in',
  'zoho.eu',
  'tutanota.com',
  'tutanota.de',
  'tutamail.com',
  'tuta.io',
  'tuta.com',
  'fastmail.com',
  'fastmail.fm',
  'hey.com',
  'inbox.com',
  'lycos.com',
  'hushmail.com',
  'mailfence.com',
  'posteo.de',
  'posteo.net',
  // India
  'rediff.com',
  'sify.com',
  'indiatimes.com',
  'in.com',
  // Russia, China, Korea
  'mail.ru',
  'inbox.ru',
  'list.ru',
  'bk.ru',
  'rambler.ru',
  'ya.ru',
  'qq.com',
  'foxmail.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'sina.cn',
  'sohu.com',
  'aliyun.com',
  'naver.com',
  'daum.net',
  'hanmail.net',
  // Europe, North America, Australia (internet-provider mailboxes)
  'web.de',
  't-online.de',
  'freenet.de',
  'laposte.net',
  'orange.fr',
  'free.fr',
  'sfr.fr',
  'wanadoo.fr',
  'libero.it',
  'virgilio.it',
  'btinternet.com',
  'sky.com',
  'virginmedia.com',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'bellsouth.net',
  'cox.net',
  'charter.net',
  'earthlink.net',
  'rogers.com',
  'shaw.ca',
  'sympatico.ca',
  'bigpond.com',
  'bigpond.net.au',
  'optusnet.com.au',
  // Throwaway inboxes
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'sharklasers.com',
  'grr.la',
  '10minutemail.com',
  '10minutemail.net',
  'temp-mail.org',
  'temp-mail.io',
  'tempmail.com',
  'tempmail.net',
  'tempr.email',
  'discard.email',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'trashmail.com',
  'getnada.com',
  'maildrop.cc',
  'dispostable.com',
  'mintemail.com',
  'mohmal.com',
  'emailondeck.com',
  'throwawaymail.com',
  'fakeinbox.com',
  'mailnesia.com',
  'mytemp.email',
  'burnermail.io',
  'moakt.com',
  'dropmail.me',
  '1secmail.com',
]);

/** Large providers with many country domains: gmail.com, yahoo.co.in, outlook.de, hotmail.co.uk, … */
const PERSONAL_BRANDS =
  /^(?:gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|aol|gmx|yandex|icloud|protonmail|rediffmail|zohomail)\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

// The characters work addresses use in practice (letters, digits, . _ % + ' -), with no leading,
// trailing or double dots. Stricter than the standard allows, on purpose: unusual addresses are far
// more often typos than real mailboxes.
const LOCAL_PART = /^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Lower case, no surrounding spaces. Addresses are compared (and fingerprinted) in this form. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isPersonalDomain(domain: string): boolean {
  return PERSONAL_DOMAINS.has(domain) || PERSONAL_BRANDS.test(domain);
}

/** Checks that `raw` is a well-formed address that isn't at a personal or throwaway mailbox provider. */
export function checkWorkEmail(raw: string): EmailCheck {
  const email = normalizeEmail(raw);
  const fail = (problem: EmailProblem): EmailCheck => ({ ok: false, problem, message: EMAIL_MESSAGES[problem] });
  if (!email) return fail('empty');
  const at = email.indexOf('@');
  if (at <= 0 || at !== email.lastIndexOf('@') || email.length > 254) return fail('format');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL_PART.test(local)) return fail('format');
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label)) || !TOP_LEVEL.test(labels[labels.length - 1])) {
    return fail('format');
  }
  if (isPersonalDomain(domain)) return fail('personal');
  return { ok: true, email };
}

/** The address with most of the name hidden, for showing it back: "kavya@company.example" -> "k•••a@company.example". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  const local = email.slice(0, at);
  const hidden = local.length <= 2 ? `${local[0]}•••` : `${local[0]}•••${local[local.length - 1]}`;
  return `${hidden}@${email.slice(at + 1)}`;
}
