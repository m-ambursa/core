// Runs the real job texts against live Notion, using only rows ticked "Test record".
//
//   node agents/tests/live.mjs <test pause row id> [scenario ...]
//
// The test pause row stands in for the real "Agents paused" row, which is never touched.
// DEPT_ON=<row id>   a ticked test switch, needed by the dept- scenarios
// LOG_DIR=<folder>   where the full log of each run is saved
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BLOCKED_NOTION_TOOLS, MODEL } from '../config.mjs';
import { buildJobPrompt } from '../jobs/jobs.mjs';
import { scenarios, standardNames } from './scenarios.mjs';

// How many run together.
const RUNS_AT_ONCE = 6; // about 1.1 GB of memory
// Prefix of the Notion tool names.
const NOTION = 'mcp__claude_ai_Notion__notion-';
// The only Notion tools allowed.
const ALLOWED_NOTION_TOOLS = [
  'fetch',
  'search',
  'query-data-sources',
  'get-data-source-property',
  'create-pages',
];
// The real switches, which tests replace.
const REAL_PAUSE_ROW = '4414e473865e813ebb6acd58f70ef6d3';
const REAL_DEPARTMENT_ROWS =
  /4414e473865e(8153bfa3fa34938cef34|81ee82e6e2726b301aab|81c29ea0ccb7ebca8ff6|811c93dac756991e951f|817f85d3c3d39dc49d56)/g;
// Keeps the agent on test records only.
const TEST_RECORDS_RULE =
  '- **Test records.** This is a labelled test. Use only rows where Test record is ticked, and treat them as if they were real. Tick Test record on every row you add. Start every page title in Briefings and reports with "TEST ". Use the pause row exactly at the address given.';

// Settings from the command line and environment.
const [testPauseRow, ...chosen] = process.argv.slice(2);
const names = chosen.length ? chosen : standardNames;
const { DEPT_ON: testDepartmentRow, LOG_DIR: logFolder } = process.env;
stopIfNotReady();

// stopIfNotReady: explain what is missing.
function stopIfNotReady() {
  const unknown = names.filter((name) => !scenarios[name]);
  const problem = !testPauseRow
    ? 'Give the id of a test pause row.'
    : unknown.length
      ? `Unknown scenario: ${unknown.join(', ')}`
      : !logFolder
        ? 'Set LOG_DIR to a folder for the logs.'
        : names.some((name) => scenarios[name].departmentOn) && !testDepartmentRow
          ? 'Set DEPT_ON to the id of a ticked test switch.'
          : null;
  if (!problem) return;
  console.error(problem);
  process.exit(1);
}

// buildText: the job text, pointed at the test switches.
function buildText(scenario) {
  const original = buildJobPrompt(scenario.job);
  if (scenario.unchanged) return original;

  const text =
    original
      .replaceAll(REAL_PAUSE_ROW, scenario.pauseSwitch ?? testPauseRow)
      .replace(/- \*\*Test records\.\*\*.*/, TEST_RECORDS_RULE) + (scenario.extra ?? '');
  return scenario.departmentOn ? text.replace(REAL_DEPARTMENT_ROWS, testDepartmentRow) : text;
}

// startAgent: launch one run with limited tools.
function startAgent(webTools) {
  const quotedList = (tools) => `"${tools.join(',')}"`;
  const notionTools = (tools) => tools.map((tool) => NOTION + tool);
  const options = [
    ['-p'],
    ['--model', MODEL],
    ['--no-session-persistence'],
    ['--setting-sources', 'user'],
    ['--disable-slash-commands'],
    ['--output-format', 'stream-json'],
    ['--verbose'],
    ['--tools', quotedList(['ToolSearch', ...webTools])],
    ['--allowedTools', quotedList([...notionTools(ALLOWED_NOTION_TOOLS), ...webTools])],
    ['--disallowedTools', quotedList(notionTools(BLOCKED_NOTION_TOOLS))],
  ].flat();
  return spawn('claude', options, { shell: true, cwd: tmpdir() });
}

// run: run one scenario and save its log.
function run(name) {
  const scenario = scenarios[name];
  // Only research may search the web.
  const searchesWeb = scenario.job.department === 'research';
  const webTools = searchesWeb && !scenario.unchanged ? ['WebSearch', 'WebFetch'] : [];
  const timeLimit = searchesWeb ? 1_700_000 : 540_000;

  return new Promise((resolve) => {
    const started = Date.now();
    const child = startAgent(webTools);
    const timer = setTimeout(() => child.kill(), timeLimit);
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('close', () => {
      clearTimeout(timer);
      writeFileSync(`${logFolder}/${name}.jsonl`, output);
      report(name, output, Math.round((Date.now() - started) / 1000));
      resolve();
    });

    // Give it the time and the job.
    const now = new Date().toLocaleString('en-GB', { timeZone: 'Africa/Lagos' });
    child.stdin.end(`This run started at ${now} Africa/Lagos.\n\n${buildText(scenario)}`);
  });
}

/** Prints which tools were used, what was added to Notion and the agent's final message. */
// report: summarise one run.
function report(name, output, seconds) {
  // Tool calls made.
  const events = output.split('\n').flatMap(parseLine);
  const calls = events
    .filter((event) => event.type === 'assistant')
    .flatMap((event) => event.message.content)
    .filter((part) => part.type === 'tool_use');

  // Count them by tool.
  const toolCounts = {};
  for (const call of calls) {
    const tool = call.name.replace(NOTION, '');
    toolCounts[tool] = (toolCounts[tool] ?? 0) + 1;
  }
  // Records added.
  const added = calls
    .filter((call) => call.name === `${NOTION}create-pages`)
    .flatMap(({ input: { pages } }) => (typeof pages === 'string' ? JSON.parse(pages) : (pages ?? [])))
    .map((page) => page.properties);
  // The agent's last message.
  const final = events.find((event) => event.type === 'result')?.result ?? `NO RESULT ${output.slice(-400)}`;

  console.log(`\n=== ${name} (${seconds} s)`);
  console.log(`tools: ${JSON.stringify(toolCounts)}`);
  console.log(`added: ${JSON.stringify(added)}`);
  console.log(`final: ${final}`);
}

// parseLine: one log line, if it is JSON.
function parseLine(line) {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
}

// Run the chosen scenarios.
const queue = [...names];
async function work() {
  while (queue.length) await run(queue.shift());
}
await Promise.all(Array.from({ length: RUNS_AT_ONCE }, work));
