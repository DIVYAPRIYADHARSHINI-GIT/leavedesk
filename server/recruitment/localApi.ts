// Recruitment sandbox routes, used by localhost and the separate protected hosted preview.
// Never import from server/api.ts or the live leave handler.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import { HOSTED_REVIEWER_DISPLAY_NAME, isHostedRecruitmentExample } from '../../src/lib/hostedRecruitmentExamples';
import { canManageInterviews, RECRUITMENT_API } from '../../src/lib/recruitmentTypes';
import { HttpError, isObject, readBody, send } from '../http';
import { createDemoAuth } from './demoAuth';
import { DEMO_STAFF } from './fixtures';
import { createInterviewService } from './interviews';

export { createFakeProviders } from './fakeProviders';
export { seedRecruitment } from './seed';
export { runRecruitmentTick } from './worker';

interface Options {
  pool: Pool;
  now: () => Date;
  origin: string;
  adminEmail: string;
  hostedExamplesOnly?: boolean;
}

export function createRecruitmentHandler({ pool, now, origin, adminEmail, hostedExamplesOnly = false }: Options) {
  const auth = createDemoAuth(pool, now, hostedExamplesOnly ? '' : adminEmail);
  const interviews = createInterviewService(pool, now);
  const checkExample = (input: unknown, mayManage: boolean) => {
    if (hostedExamplesOnly && mayManage && !isHostedRecruitmentExample(input)) {
      throw new HttpError(422, 'fictional_example_required', 'Choose a built-in fictional candidate. Custom candidate details, locations and notes are off in the hosted preview.');
    }
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', origin);
      if (url.origin !== origin) throw new HttpError(403, 'forbidden', 'Use the local sandbox address.');
      const path = url.pathname.slice(RECRUITMENT_API.length);
      const method = req.method ?? 'GET';
      if (method !== 'GET' && req.headers.origin !== origin) throw new HttpError(403, 'forbidden', 'A same-origin request is required.');
      if ((method === 'POST' || method === 'PUT') && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
        throw new HttpError(415, 'validation', 'Send JSON to this endpoint.');
      }

      if (method === 'GET' && path === '/accounts') return send(res, 200, { accounts: DEMO_STAFF });
      if (method === 'GET' && path === '/session') return send(res, 200, { account: await auth.session(req) });
      if (method === 'DELETE' && path === '/session') {
        await auth.signOut(req, res);
        return send(res, 204);
      }
      if (method === 'POST' && path === '/auth/code') return send(res, 200, await auth.issue(await readBody(req)));
      if (method === 'POST' && path === '/auth/verify') {
        const body = await readBody(req);
        const signIn = hostedExamplesOnly && isObject(body) ? { ...body, displayName: HOSTED_REVIEWER_DISPLAY_NAME } : body;
        return send(res, 200, { account: await auth.verify(signIn, req, res) });
      }

      const actor = await auth.session(req);
      if (!actor) throw new HttpError(401, 'unauthorized', 'Verify a fictional staff account to use recruitment.');
      const key = req.headers['idempotency-key'];
      if (method === 'GET' && path === '/interviewers') return send(res, 200, { interviewers: await interviews.interviewers(actor) });
      if (method === 'GET' && path === '/calendar') return send(res, 200, { interviews: await interviews.calendar(actor, url.searchParams.get('month') ?? '') });
      if (method === 'GET' && path === '/interviews') return send(res, 200, { interviews: await interviews.list(actor) });
      if (method === 'POST' && path === '/interviews') {
        const body = await readBody(req);
        checkExample(body, canManageInterviews(actor.role));
        return send(res, 201, await interviews.create(actor, body, key));
      }
      const match = /^\/interviews\/([^/]+)(?:\/(cancel|complete))?$/.exec(path);
      if (match) {
        const [, id, action] = match;
        if (!action && method === 'GET') return send(res, 200, await interviews.get(actor, id));
        if (!action && method === 'PUT') {
          const body = await readBody(req);
          checkExample(isObject(body) ? body.input : undefined, canManageInterviews(actor.role));
          return send(res, 200, await interviews.update(actor, id, body, key));
        }
        if (method === 'POST' && (action === 'cancel' || action === 'complete')) {
          return send(res, 200, await interviews.transition(actor, id, action, await readBody(req), key));
        }
      }
      throw new HttpError(404, 'not_found', 'There is no recruitment route at this address.');
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { ...error.extra, code: error.code, message: error.message });
      // Never relay raw driver messages, database rows, codes, secrets, or request bodies.
      return send(res, 503, { code: 'unavailable', message: 'The local recruitment service could not finish this request. Try again.' });
    }
  };
}
