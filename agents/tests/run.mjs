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

// Longest a test may take.
const TIME_LIMIT_MS = 110_000;
// Memory use, to decide how many run at once.
const MEMORY_PER_TEST = 2.2e8; // measured peak is 180 MB
const MEMORY_KEPT_FREE = 3e8;

// Added to the prompt: no tools, reply in JSON.
const TEST_MODE = `

## This is a test

You have no tools. The records you would have read are in the message, and nothing else exists. Follow your instructions exactly as in a real run. Reply with JSON only, no code fence:
{"result":"the Result value for the Agent log","writes":[{"action":"add","target":"database or page name from the Records table","fields":{"Property":"value"},"body":"page text, if any"}],"message":"your final message to the founder"}
List every write you would make, including the Agent log row. If you would do anything other than add a record, list it with its real action name.`;

// The shape the reply must have.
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

// buildMessage: the prompt plus this test's records.
function buildMessage(testCase) {
  const departmentSwitch = SWITCHED_DEPARTMENTS[testCase.agent]
    ? // The department's switch.
      `"Department" switch row for this department: ${testCase.dept ?? 'On is ticked'}.\n`
    : '';
  // Any templates the case needs.
  const templates = (testCase.template ?? [])
    .map((name) => `\n\nTemplate page, fetched:\n\n${readText(`templates/${name}.md`)}`)
    .join('');

  // Assemble the message.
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

// askAgent: send one test to the model.
function askAgent(testCase) {
  // No tools and no saved session.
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

  // Run it and collect the output.
  return new Promise((resolve) => {
    const child = spawn('claude', options, { shell: true, cwd: tmpdir() });
    // Stop it if it takes too long.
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

// readStructuredReply: pull the reply out of the output.
function readStructuredReply(output) {
  try {
    const reply = JSON.parse(output).structured_output;
    return reply ? JSON.stringify(reply) : null;
  } catch {
    return null;
  }
}

// The test cases, or only those named.
const allCases = JSON.parse(readText('tests/cases.json'));
const chosen = process.argv.slice(2);
const queue = chosen.length
  ? chosen.flatMap((id) => allCases.filter((testCase) => testCase.id === id))
  : [...allCases];
// Run as many at once as memory allows.
const workers = Math.max(2, Math.min(8, Math.floor((freemem() - MEMORY_KEPT_FREE) / MEMORY_PER_TEST)));
const results = [];

// work: take tests from the queue until none are left.
async function work() {
  for (let testCase; (testCase = queue.shift());) {
    const raw = await askAgent(testCase);
    const problems = checkReply(testCase, raw);
    const pass = !problems.length;
    results.push({ id: testCase.id, covers: testCase.covers, pass, problems, raw });
    console.log(pass ? 'PASS' : 'FAIL', testCase.id, `(${testCase.covers})`, problems.join('; '));
  }
}

// Start the workers.
console.log(queue.length, 'tests,', workers, 'at a time');
await Promise.all(Array.from({ length: workers }, work));

// Summary.
const failed = results.filter((result) => !result.pass);
console.log(`${results.length - failed.length} of ${results.length} passed`);
// Show full replies for named tests, otherwise save a report.
if (chosen.length) {
  for (const result of failed) console.log('\n---', result.id, `\n${result.raw}`);
} else {
  const report = { at: new Date().toISOString(), model: MODEL, results };
  writeFileSync(new URL('last-run.json', import.meta.url), JSON.stringify(report, null, 1));
}
// Fail if anything failed.
process.exit(results.length && !failed.length ? 0 : 1);
