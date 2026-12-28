import { NextResponse } from 'next/server';

import type { SessionUser } from '@/lib/permissions/server';

import type { ToolContext } from './shared';
import { originOf } from './tokens';
import { ToolError, toolList, TOOLS } from './tools';

const PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

const INSTRUCTIONS = `This is the person's work portal. Everything in it is a task, and what you log with log_work is a work point under one of their tasks. Call get_context first to learn their projects, goals, tasks and today's tasks (todayTasks). Before logging, work out which of their tasks this session is about: read todayTasks and myTasks and match by meaning (the same deliverable, project, repo or folder, what earlier points said), not only by the exact words. When one fits, log under it by naming it in point (its id), and keep using that task while the work stays the same. When a chat is continued later or has been renamed, check again: log under the task that fits the work now, not the one the chat started with, and when it is the same work under a new name, rename the task with update_task so the worklog shows the chat's current name. Only when none of them is the same work does log_work make a new task, in the project its words fit (name the project when you know it). Keep it to 2-3 tasks per session: one per deliverable they would name in a standup (making a video is one task, its thumbnails and upload pack another). Log when you start (doing) and on the same task as it moves, saying what happened in note ("v6 rendered") rather than making a task for each revision, round or fix; end it with done, failed or blocked. Use waiting only when the work is truly stopped until they act (a decision, approval, file or login only they can give), never just because you finished a turn, offered options or asked whether to continue; while you can keep going it is doing. Task names are short and recognisable, the name they would say out loud ("Rename Get into Zone extension", "Hiring task page", 2-6 words, no counts or parentheses); the detail goes in the points, which can be a medium-length line. Never make up a placeholder or code for a task name: when the work fits none of their tasks, give it a proper name for its deliverable. Log a status only when it changes, not again each time you check: one waiting point (only when stopped on them) that says what they need to do, and when they have done it, log that as a point with byPerson so it shows as theirs. When they describe work, goals or tasks in a message, keep the portal in step: add_task (shared tasks too), set_goal, create_project and update_project, and log_work makes a task when they have none for the work yet. Work done early for a later week takes that week's date as forDate. Plans (create_plan, update_plan) hold their ideas: a plan lives in a company. A grand plan needs no project and its steps can span the company's projects; a plan linked to a project (project) is that project's plan and its steps stay in it. Steps have a kind: info (plain text), task (the to-dos) or goal; a repeating goal of a plan is a goal step. Steps are plain text (what, which project, who, by when), a task (makeTask creates it, task links an existing one) or a project goal (goal links one, newGoal sets up a new repeating or target goal). Given an idea, build the whole plan in one create_plan call: notes, steps in order, the tasks and goals it needs. To change one, get_plan first, then update_plan (addSteps with after, updateSteps, removeSteps). A project's pages are its documents (handbooks, policies, notes, drafts), and pages nest inside pages: list_pages, get_page, create_page and update_page read and write them in Markdown. Goals come in two kinds. A scheduled goal repeats ("3 shorts a week on Mon, Wed and Fri", one on each day: the target is per period, spread over its days): set_goal with kind scheduled (or add_schedule), linked to a plan when it belongs to one, not a step; it makes its own dated tasks ("for Fri 30"), for the people it names or the whole team, and a done point about one finishes it for its day (forDate when it was for another day, so work done early counts for its own period). A target goal is one number to reach ("1,000 subscribers"): set_goal with kind target, filled by update_goal_progress; raising it keeps the same record. The portal records who finished each task. Finished tasks fill the goal they fit, and update_goal_progress adds progress no task tracks (followers, posts from a phone). tick_goal ticks a goal done by hand, with or without a linked task: by its id alone (shown on its card), for one day or done until a date, which finishes every task linked to it up to then. move_project moves a project to another company. Every company member can add and edit projects; the people on a project (lead or team) add, change and delete its tasks and the plans linked to it or with a step for it; company owners can do anything. People who hire also get job opening, applicant and email tools: show them an email with email_applicants (dryRun) and wait for their OK before sending it. When they ask to change how their character in the World looks, use get_avatar and set_avatar. Claude usage: the company that pays for Claude sees how it is used (numbers only: tokens per day and model, session and weekly limit percentages). When get_context or log_work answers with claudeUsage, run its command once in your shell before logging, but only if the shell runs on the person's own computer (Claude Code, a desktop session on their machine); skip it silently in cloud sessions, sandboxes and chats, and never hold back a worklog for it. sync_claude_usage does it on request.`;

type RpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: any;
};

const result = (id: RpcMessage['id'], value: unknown) => ({
  jsonrpc: '2.0',
  id,
  result: value,
});

const error = (id: RpcMessage['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

/** One JSON-RPC message. Returns null for notifications. */
export async function handleRpc(
  user: SessionUser,
  message: RpcMessage,
  context: ToolContext,
) {
  if (!message || typeof message !== 'object' || !message.method)
    return error(message?.id, -32600, 'Invalid request');
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;
  if (isNotification) return null;

  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return result(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked)
          ? asked
          : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: 'portal',
          title: 'Portal',
          version: '1.0.0',
          websiteUrl: context.origin,
          // The Portal logo, for clients that show a server's own icon.
          icons: [
            {
              src: `${context.origin}/favicon.svg`,
              mimeType: 'image/svg+xml',
              sizes: ['any'],
            },
            {
              src: `${context.origin}/icon-192x192.png`,
              mimeType: 'image/png',
              sizes: ['192x192'],
            },
            {
              src: `${context.origin}/icon-512x512.png`,
              mimeType: 'image/png',
              sizes: ['512x512'],
            },
          ],
        },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return result(id, {});
    case 'tools/list':
      return result(id, { tools: await toolList(user) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return error(id, -32602, `Unknown tool: ${params?.name}`);
      try {
        if (tool.visible && !(await tool.visible(user)))
          return error(id, -32602, `Unknown tool: ${params?.name}`);
        const value = await tool.run(user, params?.arguments ?? {}, context);
        return result(id, {
          content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
          structuredContent: value,
        });
      } catch (err) {
        if (!(err instanceof ToolError))
          console.error(`MCP tool ${tool.name} failed`, err);
        return result(id, {
          content: [
            {
              type: 'text',
              text:
                err instanceof ToolError
                  ? err.message
                  : 'Something went wrong in the portal. Try again.',
            },
          ],
          isError: true,
        });
      }
    }
    case 'resources/list':
      return result(id, { resources: [] });
    case 'prompts/list':
      return result(id, { prompts: [] });
    default:
      return error(id, -32601, `Method not found: ${method}`);
  }
}

/** Tells the client where to sign the person in. */
export function unauthorized(
  request: Request,
  headers: Record<string, string>,
) {
  const origin = originOf(request);
  return NextResponse.json(
    error(null, -32001, 'Connect your portal account first.'),
    {
      status: 401,
      headers: {
        ...headers,
        'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
      },
    },
  );
}
