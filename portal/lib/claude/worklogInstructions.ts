/**
 * The worklog rules people give Claude, shared by the copy-into-Claude
 * message in Settings and the one-line Claude Code installer
 * (app/claude/install.sh). Keep the statuses in step with log_work's.
 */
export const WORKLOG_RULES = `Log my work to the PORTAL work portal connector, simply.
- Everything in the portal is a task. What you log is a work point under one of my tasks.
- When you start something, call get_context and work out which of my tasks this session is about. Match by meaning, not just exact words: the same deliverable, project, repo or folder, or what its earlier points said. If one fits, log_work under it by naming it in point (its id), and keep using that task while the work stays the same.
- When a chat is continued later, or its name has changed, check again before logging. If the work is now a different deliverable, log under the task that fits it now (or a new one named for it), not the task the chat started with. If it's the same work under a new name, rename its task with update_task so my worklog shows the chat's current name.
- Only make a new task when none of my tasks (todayTasks or myTasks) is the same work. log_work then makes it in the project its words fit.
- At most 2-3 tasks per session, one per deliverable I'd mention in a standup. For example: making a video is one task, its thumbnails and upload pack is a second.
- Never make a new task for a revision, version, round or fix. Log on the same task instead (point + note, e.g. note "v6 rendered, 3 notes fixed"), so its history shows what happened when.
- Keep task names short and recognisable, 2-6 words I'd say out loud (e.g. "Rename Get into Zone extension"). Details go in the work points. Never make up a placeholder or random word as a task name.
- Log "doing" when you start, and "done", "failed" or "blocked" when it ends. Use "waiting" only when the work is truly stopped until I act (a decision, approval, file or login only I can give), saying what I need to do. Not for finishing a reply, offering options or asking whether to continue: if you can keep going, it's "doing". Don't repeat a status that hasn't changed. When I've done my part, log it with byPerson so it shows as mine.
- Once I mark a task done or failed it is closed for good, even if this session is still open. Never try to reopen it. If you do more work after that, log_work puts it on a new task that carries it on; keep logging there. A task you closed yourself can still be logged on (and reopened) within a day of closing it.
- Keep each point to one line about the outcome. Never include secrets or passwords.
- When get_context (or log_work) answers with claudeUsage, run its command once in the terminal before logging, if you are running on my own computer. It sends this Claude account's usage numbers (tokens and limit percentages, no prompts or file names) to the portal, at most once in 24 hours. Skip it in cloud sessions and chats with no terminal on my computer, and log the work either way.`;

/** Works pasted into any Claude chat, and also reads fine as saved instructions. */
export const WORKLOG_INSTRUCTIONS = `${WORKLOG_RULES}

First, save these instructions where every Claude chat on this computer reads them, not just this one. In Claude Code, add them to the global ~/.claude/CLAUDE.md (not a project's CLAUDE.md), creating the file if it doesn't exist, and keep anything already there. In the Claude app, remind me once to paste them into Settings > Profile > personal preferences. Then follow them here too. If the PORTAL connector isn't available, tell me to turn it on first.`;
