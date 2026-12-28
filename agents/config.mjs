// Settings shared by the agent scripts and their tests.
import { readFileSync } from 'node:fs';

/** The AI model the agents run on. */
export const MODEL = 'claude-sonnet-5-6';

/** Tools an agent must never have, such as editing or deleting Notion pages. */
export const BLOCKED_NOTION_TOOLS = JSON.parse(readText('jobs/blocked-tools.json'));

// The departments that have an agent.
export const DEPARTMENTS = [
  'chief-of-staff',
  'sales',
  'research',
  'finance',
  'marketing',
  'client-relations',
  'projects',
  'contractors',
  'admin',
];

/** Reads a file inside agents/ with the same line endings on every computer. */
export function readText(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}

// readPrompt: a department's prompt.
export const readPrompt = (department) => readText(`prompts/${department}.md`);
