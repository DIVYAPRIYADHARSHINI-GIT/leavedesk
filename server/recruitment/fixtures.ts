import type { DemoAccount } from '../../src/lib/recruitmentTypes';

// This directory belongs to the localhost sandbox, not the leave demo or corporate identities.
export const DEMO_STAFF: readonly DemoAccount[] = [
  { id: 'hr-mira', name: 'Mira Rao', email: 'mira.rao@brightline.example', role: 'hr' },
  { id: 'admin-dev', name: 'Dev Kapoor', email: 'dev.kapoor@brightline.example', role: 'admin' },
  { id: 'panel-ishan', name: 'Ishan Mehta', email: 'ishan.mehta@brightline.example', role: 'interviewer' },
  { id: 'panel-tara', name: 'Tara Sen', email: 'tara.sen@brightline.example', role: 'interviewer' },
  { id: 'staff-nila', name: 'Nila Thomas', email: 'nila.thomas@brightline.example', role: 'employee' },
];

/** A fixture assumed to be enrolled before alerting began. No historical login date is fabricated. */
export const EXISTING_ACCOUNT_IDS: ReadonlySet<string> = new Set(['panel-tara']);
export const findDemoStaff = (id: string) => DEMO_STAFF.find((staff) => staff.id === id);
export const isSampleAddress = (email: string) =>
  email.length <= 254 && /^[a-z\d_%+'-]+(?:\.[a-z\d_%+'-]+)*@(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+example$/i.test(email) && email.indexOf('@') <= 64;
