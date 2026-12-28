// The scheduled jobs. Each one gives a department's prompt a single instruction. Times are Africa/Lagos.
import { readPrompt } from '../config.mjs';

// File name, department, display name, schedule and instruction for each job.
export const jobs = [
  {
    file: '1-daily-briefing',
    department: 'chief-of-staff',
    name: 'NexCove 1 - Daily briefing',
    runs: 'Monday to Friday, 07:00',
    cron: '0 7 * * 1-5',
    instruction:
      'Run the daily briefing: Briefing writer, Deadline monitor and Router. Do not do the weekly report.',
  },
  {
    file: '2-weekly-prospects',
    department: 'research',
    name: 'NexCove 2 - Weekly prospects',
    runs: 'Monday, 09:00',
    cron: '0 9 * * 1',
    instruction:
      "Run the Market scout for this week's prospects. Do not do the tender scout or the competitor monitor.",
  },
  {
    file: '3-follow-ups',
    department: 'sales',
    name: 'NexCove 3 - Follow-up drafts',
    runs: 'Monday to Friday, 08:00',
    cron: '0 8 * * 1-5',
    instruction:
      'Run the Outreach writer (follow-ups) only. Put "Check for a reply before sending" at the top of every draft, because you cannot see the inbox.',
  },
  {
    file: '4-payment-reminders',
    department: 'finance',
    name: 'NexCove 4 - Payment reminders',
    runs: 'Monday to Friday, 08:30',
    cron: '30 8 * * 1-5',
    instruction:
      'Run the Freshness check, then Collections (reminders), then list accepted milestones that have no invoice yet and prepare those invoice drafts. If the finance summary is not connected, draft nothing, log "Partial" and say so.',
  },
  {
    file: '5-weekly-report',
    department: 'chief-of-staff',
    name: 'NexCove 5 - Weekly report',
    runs: 'Friday, 16:00',
    cron: '0 16 * * 5',
    instruction: 'Run the Weekly report only. Do not write a daily briefing.',
  },
  // The jobs below also stop by themselves while its "Department" switch in Settings is off.
  {
    file: '6-marketing-batch',
    department: 'marketing',
    name: 'NexCove 6 - Weekly content batch',
    runs: 'Wednesday, 09:00',
    cron: '0 9 * * 3',
    instruction: 'Run the weekly batch: Planner, then Writer, then Analyst.',
  },
  {
    file: '7-client-updates',
    department: 'client-relations',
    name: 'NexCove 7 - Weekly client updates',
    runs: 'Friday, 10:00',
    cron: '0 10 * * 5',
    instruction:
      'Run the weekly updates: Status writer, then Check-ins and renewals. Do not handle enquiries, onboarding or replies.',
  },
  {
    file: '8-project-check',
    department: 'projects',
    name: 'NexCove 8 - Daily project check',
    runs: 'Monday to Friday, 08:15',
    cron: '15 8 * * 1-5',
    instruction:
      'Run the daily check: Milestone tracker, then Risk monitor. Do not write the weekly report or register projects.',
  },
  {
    file: '9-project-margin',
    department: 'projects',
    name: 'NexCove 9 - Weekly margin and risk',
    runs: 'Friday, 15:00',
    cron: '0 15 * * 5',
    instruction: 'Write the weekly margin and risk report only.',
  },
  {
    file: '10-contractor-check',
    department: 'contractors',
    name: 'NexCove 10 - Weekly contractor check',
    runs: 'Monday, 10:00',
    cron: '0 10 * * 1',
    instruction: 'Run the weekly check only.',
  },
  {
    file: '11-admin-check',
    department: 'admin',
    name: 'NexCove 11 - Monthly admin check',
    runs: 'Day 10 of each month, 09:00',
    cron: '0 9 10 * *',
    instruction: 'Run the monthly check: Subscription tracker, then Records keeper.',
  },
];

/** The full text a scheduled job runs with: its instruction, then the department's prompt without the parts for people. */
// buildJobPrompt: assemble one job's text.
export function buildJobPrompt(job) {
  // Remove the state line, comments and test cases.
  const prompt = readPrompt(job.department)
    .replace(/^\*\*State:\*\*.*\n\n/m, '')
    .replace(/<!--.*?-->\n/g, '')
    .replace(/\n## Test cases\n[\s\S]*$/, '\n')
    .trim();

  // Opening line, then the task, then the prompt.
  return [
    'You are the NexCove agent described below. This is an unattended scheduled run, so do not ask questions: follow the instructions, then stop.',
    `**Your job now:** ${job.instruction}`,
    `${prompt}\n`,
  ].join('\n\n');
}
