// Writes the ready-to-paste text of every scheduled job to agents/jobs/generated.
// Run it after changing a prompt: npm run agents:build
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildJobPrompt, jobs } from './jobs.mjs';

// Folder for the generated files.
const folder = new URL('generated/', import.meta.url);
mkdirSync(folder, { recursive: true });

// One file per job.
for (const job of jobs) {
  const text = buildJobPrompt(job);
  writeFileSync(new URL(`${job.file}.txt`, folder), text);
  console.log(job.file, text.length, 'characters');
}
