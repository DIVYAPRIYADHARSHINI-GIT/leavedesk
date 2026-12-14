import type { InterviewInput } from './recruitmentTypes';

type Sample = Pick<InterviewInput, 'candidateName' | 'candidateEmail' | 'position' | 'round' | 'locationType' | 'location' | 'notes'>;

// The hosted reviewer can set times and assign a fictional panel, but cannot enter their own
// candidate names, email addresses, meeting links or notes. The localhost sandbox is unchanged.
export const HOSTED_RECRUITMENT_EXAMPLES = [
  { candidateName: 'Alex Quinn', candidateEmail: 'alex.quinn@candidates.example', position: 'Product Designer', round: 'Portfolio review',
    locationType: 'online', location: 'https://meet.brightline.example/portfolio', notes: '' },
  { candidateName: 'River Chen', candidateEmail: 'river.chen@candidates.example', position: 'QA Engineer', round: 'Technical interview',
    locationType: 'office', location: 'Cedar Room · Fictional Brightline office', notes: '' },
  { candidateName: 'Jordan Vale', candidateEmail: 'jordan.vale@candidates.example', position: 'Data Analyst', round: 'Case study',
    locationType: 'online', location: 'https://meet.brightline.example/case-study', notes: '' },
] as const satisfies readonly Sample[];

export const HOSTED_REVIEWER_DISPLAY_NAME = 'Fictional reviewer';

export function isHostedRecruitmentExample(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const fields = value as Record<string, unknown>;
  return HOSTED_RECRUITMENT_EXAMPLES.some((example) => Object.entries(example).every(([key, text]) => fields[key] === text));
}
