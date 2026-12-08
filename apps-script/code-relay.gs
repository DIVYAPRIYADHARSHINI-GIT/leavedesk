/**
 * LeaveDesk sign-in code relay: a Google Apps Script web app.
 *
 * Sends LeaveDesk's 6-digit sign-in codes from the Gmail account this script runs in, so Google
 * sends and signs them as that Gmail address. Paste this whole file into a new project at
 * script.google.com, signed in only to the Gmail account made for the codes.
 *
 * No secrets in this file: setUp() creates them in Script Properties. Addresses and codes are only
 * used to send the email; they are not stored or logged.
 */

/**
 * Apps that may use this relay. The daily limits keep them inside Gmail's 100 emails a day.
 * To add an app later: copy the leavedesk entry with its own id, name and limit, then run setUp().
 */
const APPS = {
  leavedesk: {
    name: 'LeaveDesk',
    dailyLimit: 30,
    about: 'LeaveDesk is a demo leave-management app. Everyone who signs in shares the same sample data.',
  },
};

/** The daily limits restart at midnight, India time. */
const TIME_ZONE = 'Asia/Kolkata';

/** For sendTestCode() only: your own address. Leave it '' to send the test to this Gmail account. */
const TEST_TO = '';

/** Exactly one address: no lists, spaces or line breaks. */
const ADDRESS = /^[^\s@,;:<>()[\]"\\\x00-\x1f\x7f]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,63}$/;

/** Run once from the editor. Creates a secret for each app that doesn't have one yet. */
function setUp() {
  const properties = PropertiesService.getScriptProperties();
  Object.keys(APPS).forEach(function (id) {
    if (!properties.getProperty(secretName_(id))) {
      // Two random UUIDs without the dashes: 64 hex characters, 244 random bits.
      properties.setProperty(secretName_(id), (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
    }
  });
  console.log('Ready. The secrets are in Project Settings > Script Properties.');
}

/** Run from the editor: emails a sample code to TEST_TO, or to this Gmail account. */
function sendTestCode() {
  const to = TEST_TO.trim() || Session.getEffectiveUser().getEmail();
  sendCodeEmail_(APPS.leavedesk, to, '123456', 10);
  console.log('Test email sent. This account can send ' + MailApp.getRemainingDailyQuota() + ' more today.');
}

/** Opening the web app address in a browser shows this, which proves the deployment is public. */
function doGet() {
  return json_({ ok: true, service: 'sign-in code relay' });
}

/**
 * Called by the app's server with { app, secret, to, code, minutes }. Answers { ok: true } or
 * { ok: false, error }, error being one of bad_request, unknown_app, not_set_up, bad_secret,
 * bad_address, daily_limit, quota, busy, send_failed.
 */
function doPost(e) {
  let request = null;
  try {
    request = JSON.parse(e && e.postData ? e.postData.contents : '');
  } catch (error) {
    request = null;
  }
  if (!request || typeof request !== 'object') return json_({ ok: false, error: 'bad_request' });

  const id = typeof request.app === 'string' ? request.app : '';
  if (!Object.prototype.hasOwnProperty.call(APPS, id)) return json_({ ok: false, error: 'unknown_app' });
  const properties = PropertiesService.getScriptProperties();
  const secret = properties.getProperty(secretName_(id));
  if (!secret) return json_({ ok: false, error: 'not_set_up' });
  if (typeof request.secret !== 'string' || !sameText_(request.secret, secret)) return json_({ ok: false, error: 'bad_secret' });

  const to = typeof request.to === 'string' ? request.to.trim() : '';
  if (to.length > 254 || !ADDRESS.test(to)) return json_({ ok: false, error: 'bad_address' });
  const code = request.code;
  const minutes = request.minutes;
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return json_({ ok: false, error: 'bad_request' });
  if (typeof minutes !== 'number' || !(minutes >= 1 && minutes <= 60) || Math.floor(minutes) !== minutes) {
    return json_({ ok: false, error: 'bad_request' });
  }

  // One send at a time, so the daily count stays right when requests arrive together.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return json_({ ok: false, error: 'busy' });
  try {
    const app = APPS[id];
    const today = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
    const countName = 'SENT_TODAY_' + id.toUpperCase();
    const saved = String(properties.getProperty(countName) || '').split(' ');
    const sent = saved[0] === today ? Number(saved[1]) || 0 : 0;
    if (sent >= app.dailyLimit) return json_({ ok: false, error: 'daily_limit' });
    if (MailApp.getRemainingDailyQuota() < 1) return json_({ ok: false, error: 'quota' });
    try {
      sendCodeEmail_(app, to, code, minutes);
    } catch (error) {
      const message = String(error);
      if (/too many times/i.test(message)) return json_({ ok: false, error: 'quota' });
      if (/invalid email/i.test(message)) return json_({ ok: false, error: 'bad_address' });
      return json_({ ok: false, error: 'send_failed' });
    }
    properties.setProperty(countName, today + ' ' + (sent + 1));
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

/** The email: no links, no images, nothing the visitor typed except the address it goes to. */
function sendCodeEmail_(app, to, code, minutes) {
  const ignore = 'If you didn’t ask for this code, you can ignore this email. Nothing happens unless the code is entered.';
  const enter = 'Enter it on the ' + app.name + ' sign-in page within ' + minutes + ' minutes. It works once.';
  MailApp.sendEmail({
    to: to,
    subject: code + ' is your ' + app.name + ' sign-in code',
    name: app.name + ' demo',
    body: ['Your ' + app.name + ' sign-in code is ' + code, '', enter, '', ignore, '', app.about].join('\n'),
    htmlBody:
      '<div style="max-width:480px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">' +
      '<p style="margin:0 0 8px;font-size:15px;">Your ' + app.name + ' sign-in code is</p>' +
      '<p style="margin:0 0 20px;font-size:32px;font-weight:bold;letter-spacing:6px;font-family:Courier New,Courier,monospace;">' + code + '</p>' +
      '<p style="margin:0 0 12px;font-size:14px;line-height:1.5;">' + enter + '</p>' +
      '<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#475569;">' + ignore + '</p>' +
      '<p style="margin:0;font-size:12px;line-height:1.5;color:#475569;">' + app.about + '</p>' +
      '</div>',
  });
}

function secretName_(id) {
  return 'SECRET_' + id.toUpperCase();
}

/** Compares in a time that doesn't depend on where the strings differ. */
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function json_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
