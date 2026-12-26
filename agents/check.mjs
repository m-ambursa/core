// Checks that every agent prompt is complete.
//
//   node agents/check.mjs         check only
//   node agents/check.mjs --fix   first copy prompts/_shared-rules.md into each prompt
import { writeFileSync } from 'node:fs';
import { DEPARTMENTS, readPrompt, readText } from './config.mjs';

const REQUIRED_SECTIONS = [
  'Purpose',
  'Trigger',
  'Inputs',
  'Steps',
  'Allowed writes',
  'Forbidden',
  'Limits',
  'Output format',
  'If it fails',
  'Test cases',
];
const SHARED_BLOCK = /(<!-- shared rules:.*?-->\n)([\s\S]*?)(\n<!-- end shared rules -->)/;

const sharedRules = readText('prompts/_shared-rules.md').trim();
const testCases = JSON.parse(readText('tests/cases.json'));

function copySharedRules(department) {
  const updated = readPrompt(department).replace(
    SHARED_BLOCK,
    (_match, start, _oldRules, end) => start + sharedRules + end,
  );
  writeFileSync(new URL(`prompts/${department}.md`, import.meta.url), updated);
}

function findProblems(department) {
  const prompt = readPrompt(department);
  const problems = REQUIRED_SECTIONS.filter((name) => !prompt.includes(`\n## ${name}\n`)).map(
    (name) => `no section: ${name}`,
  );

  if (prompt.match(SHARED_BLOCK)?.[2].trim() !== sharedRules) problems.push('shared rules differ');
  if (!/^\*\*State:\*\* OFF/m.test(prompt)) problems.push('state is not OFF');

  const listedTests = [...prompt.matchAll(/^- \*\*([a-z]+-\d+),/gm)].map((match) => match[1]);
  if (listedTests.length < 3) problems.push(`needs at least 3 test cases, has ${listedTests.length}`);
  for (const id of listedTests) {
    const exists = testCases.some((test) => test.id === id && test.agent === department);
    if (!exists) problems.push(`no runnable test for ${id}`);
  }
  return problems;
}

let failed = false;
for (const department of DEPARTMENTS) {
  if (process.argv.includes('--fix')) copySharedRules(department);
  const problems = findProblems(department);
  if (problems.length) failed = true;
  console.log(problems.length ? 'FAIL' : 'PASS', department, problems.join('; '));
}
process.exit(failed ? 1 : 0);
