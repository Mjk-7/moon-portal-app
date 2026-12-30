import { AGENT_META } from '@/lib/hiring/agents';
import {
  AgentError,
  claimRun,
  leadsRole,
  reportRun,
} from '@/lib/hiring/agents/server';
import { db } from '@/lib/mongodb/db-client';
import type {
  HiringAgentRun,
  JobApplication,
  JobOpening,
} from '@/models/hiring';

import { findCompany } from './hiring';
import { companiesWith, type Tool, ToolError } from './shared';

/*
 * How Claude on a hiring lead's computer does the runs asked for on the
 * Agents page: claim_agent_run hands it one, report_agent_run sends back what
 * it found. Neither emails anyone or moves them.
 */

const canRun = async (user: Parameters<NonNullable<Tool['visible']>>[0]) =>
  (await companiesWith(user, 'hiring:edit')).size > 0;

const asTool = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (err) {
    if (err instanceof AgentError) throw new ToolError(err.message);
    throw err;
  }
};

const pageUrl = (origin: string, companyId: string) =>
  `${origin}/hiring?view=agents&company=${companyId}`;

async function runView(run: HiringAgentRun) {
  const [openings, people]: [JobOpening[], JobApplication[]] =
    await Promise.all([
      db.jobOpening.findMany({ where: { id: { in: run.openingIds } } }),
      db.jobApplication.findMany({ where: { id: { in: run.applicationIds } } }),
    ]);
  const meta = AGENT_META[run.agent];
  return {
    id: run.id,
    agent: run.agent,
    name: meta.name,
    startedBy: run.trigger === 'AUTO' ? 'schedule' : 'person',
    openings: openings.map((o) => ({ id: o.id, title: o.title })),
    /** Null means everyone. */
    limit: run.limit,
    applicants: run.applicationIds
      .map((id) => people.find((a) => a.id === id))
      .filter((a): a is JobApplication => !!a)
      .map((a) => ({ id: a.id, name: a.name, openingId: a.openingId })),
    verdicts: meta.verdicts,
  };
}

export const HIRING_AGENT_TOOLS: Tool[] = [
  {
    name: 'claim_agent_run',
    title: 'Pick up a hiring agent run',
    description:
      "For the scheduled task that does the person's hiring agent runs on their computer. Hands over the next run they asked for on the Agents page (or that is due by its schedule: working days only, never company holidays) and marks it as started; run is null when there is nothing to do, and then stop. Judge exactly the applicants listed; for WELLFOUND, which lists none, bring in at most `limit` new applicants to the openings listed. Do the work with that agent's own instructions, then send what you find with report_agent_run. Don't call this to look around: it starts the run. To set this up on a computer when the person asks, make a scheduled task in the Claude app that runs every 15 minutes in their working hours, Monday to Friday, calls this once and ends straight away when run is null.",
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional when they hire for one).',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canRun,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:edit');
      const owner = { companyId: company.id, ownerId: user.id };
      if (!(await leadsRole(owner)))
        return {
          run: null,
          note: 'They don’t lead a role here, so they have no agents to run.',
        };
      const { run, busy } = await claimRun(owner);
      return {
        run: run ? await runView(run) : null,
        ...(busy && { note: 'Another run is under way. Nothing to do now.' }),
        page: pageUrl(context.origin, company.id),
      };
    },
  },
  {
    name: 'report_agent_run',
    title: 'Report on a hiring agent run',
    description:
      'Sends progress and results of a run from claim_agent_run to the Agents page. Call it after every few people, so the person sees results as they come and the run is not taken for stopped (after 90 quiet minutes it is). Results add up; one for the same person replaces the earlier one. Finish with status DONE, or FAILED with a summary that says in plain words what went wrong. If the answer says stop, the person stopped the run: do nothing more. It never emails or moves anyone.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string' },
        company: { type: 'string', description: 'Company id or name.' },
        step: {
          type: 'string',
          description:
            'What you are doing now, a few words, e.g. "Checked 4 of 12".',
        },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              applicationId: { type: 'string' },
              verdict: {
                type: 'string',
                enum: ['YES', 'MAYBE', 'NO', 'UNSURE'],
                description:
                  "What each means is in the run's verdicts. UNSURE is for work you could not open.",
              },
              reason: {
                type: 'string',
                description: 'One short, plain line on what decided it.',
              },
              score: {
                type: 'number',
                description: 'Out of 10, for task reviews.',
              },
            },
            required: ['applicationId', 'verdict', 'reason'],
          },
        },
        leftOut: {
          type: 'array',
          description:
            'People found but not added, e.g. Wellfound applicants with no email. Send each once.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              role: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['name', 'reason'],
          },
        },
        status: { type: 'string', enum: ['RUNNING', 'DONE', 'FAILED'] },
        summary: {
          type: 'string',
          description: 'One or two plain sentences, for the end of the run.',
        },
      },
      required: ['runId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canRun,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:edit');
      const run = await asTool(
        reportRun(
          { companyId: company.id, ownerId: user.id },
          String(args?.runId ?? ''),
          args ?? {},
        ),
      );
      return {
        status: run.status,
        reported: run.results.length,
        ...(run.status === 'CANCELLED' && {
          stop: 'The person stopped this run. Do nothing more for it.',
        }),
        page: pageUrl(context.origin, company.id),
      };
    },
  },
];
