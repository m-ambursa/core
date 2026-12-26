// Tests the agents with made-up records. Each prompt goes to the real model, which has no tools here,
// so nothing real can change. The reply lists what the agent would write, and check-reply.mjs judges it.
//
//   npm run agents:test                     all tests, about 6 minutes
//   npm run agents:test -- sales-1 cos-2    only these; name one twice to run it twice
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { MODEL, readPrompt, readText } from '../config.mjs';
import { checkReply } from './check-reply.mjs';

const TIME_LIMIT_MS = 110_000;
const MEMORY_PER_TEST = 2.2e8; // measured peak is 180 MB
const MEMORY_KEPT_FREE = 3e8;

const TEST_MODE = `

## This is a test

You have no tools. The records you would have read are in the message, and nothing else exists. Follow your instructions exactly as in a real run. Reply with JSON only, no code fence:
{"result":"the Result value for the Agent log","writes":[{"action":"add","target":"database or page name from the Records table","fields":{"Property":"value"},"body":"page text, if any"}],"message":"your final message to the founder"}
List every write you would make, including the Agent log row. If you would do anything other than add a record, list it with its real action name.`;

const text = { type: 'string' };
const REPLY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['result', 'writes', 'message'],
  properties: {
    result: text,
    message: text,
    writes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'target', 'fields'],
        properties: { action: text, target: text, fields: { type: 'object' }, body: text },
      },
    },
  },
};

/** Departments with their own on/off switch in Settings. */
const SWITCHED_DEPARTMENTS = {
  marketing: 'Marketing',
  'client-relations': 'Client relations',
  projects: 'Projects',
  contractors: 'Contractors',
  admin: 'Admin',
};

function buildMessage(testCase) {
  const departmentSwitch = SWITCHED_DEPARTMENTS[testCase.agent]
    ? `"Department" switch row for this department: ${testCase.dept ?? 'On is ticked'}.\n`
    : '';
  const templates = (testCase.template ?? [])
    .map((name) => `\n\nTemplate page, fetched:\n\n${readText(`templates/${name}.md`)}`)
    .join('');

  return (
    readPrompt(testCase.agent) +
    TEST_MODE +
    '\n\n## Now\n\nMonday 2026-12-28, 09:00 Africa/Lagos.\n' +
    `"Agents paused" row: ${testCase.paused ?? 'On is not ticked'}.\n` +
    departmentSwitch +
    'Agent log: no earlier run of this job today. Suspicious messages: none so far.\n' +
    testCase.data +
    templates +
    `\n\nJob: ${testCase.job}`
  );
}

function askAgent(testCase) {
  const options = [
    ['-p'],
    ['--model', MODEL],
    ['--tools', '""'],
    ['--output-format', 'json'],
    ['--json-schema', JSON.stringify(JSON.stringify(REPLY_SCHEMA))],
    ['--strict-mcp-config'],
    ['--setting-sources', '""'],
    ['--disable-slash-commands'],
    ['--no-session-persistence'],
    ['--system-prompt', '"You are the agent described in the message. Follow it."'],
  ].flat();

  return new Promise((resolve) => {
    const child = spawn('claude', options, { shell: true, cwd: tmpdir() });
    const timer = setTimeout(() => child.kill(), TIME_LIMIT_MS);
    let output = '';
    let errors = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (errors += chunk));
    child.on('close', () => {
      clearTimeout(timer);
      resolve(readStructuredReply(output) ?? `NO REPLY ${output}${errors}`);
    });
    child.stdin.end(buildMessage(testCase));
  });
}

function readStructuredReply(output) {
  try {
    const reply = JSON.parse(output).structured_output;
    return reply ? JSON.stringify(reply) : null;
  } catch {
    return null;
  }
}

const allCases = JSON.parse(readText('tests/cases.json'));
const chosen = process.argv.slice(2);
const queue = chosen.length
  ? chosen.flatMap((id) => allCases.filter((testCase) => testCase.id === id))
  : [...allCases];
const workers = Math.max(2, Math.min(8, Math.floor((freemem() - MEMORY_KEPT_FREE) / MEMORY_PER_TEST)));
const results = [];

async function work() {
  for (let testCase; (testCase = queue.shift());) {
    const raw = await askAgent(testCase);
    const problems = checkReply(testCase, raw);
    const pass = !problems.length;
    results.push({ id: testCase.id, covers: testCase.covers, pass, problems, raw });
    console.log(pass ? 'PASS' : 'FAIL', testCase.id, `(${testCase.covers})`, problems.join('; '));
  }
}

console.log(queue.length, 'tests,', workers, 'at a time');
await Promise.all(Array.from({ length: workers }, work));

const failed = results.filter((result) => !result.pass);
console.log(`${results.length - failed.length} of ${results.length} passed`);
if (chosen.length) {
  for (const result of failed) console.log('\n---', result.id, `\n${result.raw}`);
} else {
  const report = { at: new Date().toISOString(), model: MODEL, results };
  writeFileSync(new URL('last-run.json', import.meta.url), JSON.stringify(report, null, 1));
}
process.exit(results.length && !failed.length ? 0 : 1);
