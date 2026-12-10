#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  exportJsonReport,
  exportJUnitXml,
  exportLiteLlmConfig,
  exportMarkdownReport,
  exportPatchedWorkflow,
  exportPythonLangGraphRouter,
  exportTypeScriptRouter,
  type FlowbenchReportDocument,
} from '@flowbench/exporters';
import { computeCallCostUsd, getModelSpec, MODEL_CATALOG } from '@flowbench/metrics';
import { FlowOptimizer } from '@flowbench/optimizer';
import {
  type CaseNodeSpec,
  type GoldenDataset,
  type GoldenTestCase,
  LiveProviderClient,
  type RecordedModelOutcome,
  WorkflowRunner,
} from '@flowbench/runner';
import { parseWorkflow } from '@flowbench/workflow';

interface ParsedArgs {
  command: string;
  flags: Record<string, string | boolean>;
  maps: Record<string, string>;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const [, , rawCommand = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  const maps: Record<string, string> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    let key: string;
    let val: string | boolean = true;

    if (eqIdx > 0) {
      key = token.slice(2, eqIdx);
      val = token.slice(eqIdx + 1);
    } else {
      key = token.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith('--')) {
        val = next;
        i++;
      }
    }

    if (key === 'map' && typeof val === 'string') {
      const mIdx = val.indexOf('=');
      if (mIdx > 0) {
        maps[val.slice(0, mIdx).trim()] = val.slice(mIdx + 1).trim();
      }
    } else {
      flags[key] = val;
    }
  }

  return { command: rawCommand, flags, maps };
}

function requireStringFlag(
  flags: Record<string, string | boolean>,
  name: string,
): string {
  const v = flags[name];
  if (typeof v !== 'string' || !v.trim()) {
    throw new Error(`Missing required flag --${name}`);
  }
  return v.trim();
}

async function writeTextFile(targetPath: string, content: string): Promise<void> {
  const abs = resolve(targetPath);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content, 'utf8');
}

function printHelp(): void {
  console.log(`flowbench - Multi-Node GenAI Workflow Model-Mix Optimizer

Commands:
  analyze     Inspect an n8n or LangGraph workflow DAG and baseline cost
  optimize    Run 2-stage sensitivity probe and Pareto beam solver
  patch-n8n   Apply model assignments or report optimum to a workflow JSON
  synth       Synthesize a golden dataset JSON from an n8n or LangGraph workflow
  report      Convert flowbench.report.json into Markdown or JUnit XML
  init        Scaffold flowbench.config.json and GitHub Actions SLA workflow

Examples:
  flowbench analyze --workflow examples/ecommerce-refund/workflow.n8n.json
  flowbench optimize --workflow examples/ecommerce-refund/workflow.n8n.json --dataset examples/ecommerce-refund/dataset.json --out-n8n workflow.optimized.n8n.json
  flowbench patch-n8n --workflow workflow.n8n.json --map intent_classifier=gemini-2.0-flash --out workflow.optimized.n8n.json
`);
}

async function runAnalyze(flags: Record<string, string | boolean>): Promise<number> {
  const workflowPath = requireStringFlag(flags, 'workflow');
  const raw = await readFile(resolve(workflowPath), 'utf8');
  const graph = parseWorkflow(raw);

  console.log(`Workflow: ${graph.name}`);
  console.log(`Format:   ${graph.format}`);
  console.log(`Nodes:    ${graph.nodes.length} total, ${graph.llmNodes.length} LLM nodes`);
  console.log(`Order:    ${graph.topologicalOrder.join(' -> ')}`);
  console.log('');

  let baselinePer1k = 0;
  for (const node of graph.llmNodes) {
    const inTok = node.avgInputTokensHint ?? 450;
    const outTok = node.avgOutputTokensHint ?? 140;
    const per1k = computeCallCostUsd(node.currentModel, inTok, outTok) * 1000;
    baselinePer1k += per1k;
    console.log(
      `  - ${node.id.padEnd(26)} role=${node.role.padEnd(12)} model=${node.currentModel.padEnd(20)} est/1k=$${per1k.toFixed(2)}`,
    );
  }
  console.log('');
  console.log(`Estimated current cost: $${baselinePer1k.toFixed(2)} / 1k runs`);
  return 0;
}

async function runOptimize(flags: Record<string, string | boolean>): Promise<number> {
  const workflowPath = requireStringFlag(flags, 'workflow');
  const datasetPath = requireStringFlag(flags, 'dataset');
  const mode = flags.mode === 'live' ? 'live' : 'replay';
  const minAccuracy =
    typeof flags['min-accuracy'] === 'string'
      ? Number(flags['min-accuracy'])
      : 0.98;
  const beamBudget =
    typeof flags['beam-budget'] === 'string'
      ? Number(flags['beam-budget'])
      : 24;
  const monthlyRuns =
    typeof flags['monthly-runs'] === 'string'
      ? Number(flags['monthly-runs'])
      : 100_000;
  const cachedPromptDiscount = Boolean(flags['cached-prompts']);

  const [workflowRaw, datasetRaw] = await Promise.all([
    readFile(resolve(workflowPath), 'utf8'),
    readFile(resolve(datasetPath), 'utf8'),
  ]);

  const graph = parseWorkflow(workflowRaw);
  const dataset = JSON.parse(datasetRaw) as GoldenDataset;
  const runner = new WorkflowRunner();
  const optimizer = new FlowOptimizer();

  const result = await optimizer.optimize(graph, dataset, runner, {
    mode,
    minAccuracy,
    beamBudget,
    monthlyRuns,
    cachedPromptDiscount,
    providerKeys: {
      openai: process.env.OPENAI_API_KEY,
      anthropic: process.env.ANTHROPIC_API_KEY,
      google: process.env.GEMINI_API_KEY,
      groq: process.env.GROQ_API_KEY,
      deepseek: process.env.DEEPSEEK_API_KEY,
      ollamaBaseUrl: process.env.OLLAMA_HOST,
    },
  });

  const patch = exportPatchedWorkflow(graph, result.optimalMix.assignments);

  console.log(`flowbench Optimization Complete: ${graph.name}`);
  console.log(
    `Sweeps: ${result.searchStats.totalSweeps} (${result.searchStats.stage1Sweeps} Stage-1 + ${result.searchStats.stage2Sweeps} Stage-2) vs ${result.searchStats.exhaustiveSpaceSize.toLocaleString()} exhaustive (${result.searchStats.reductionFactor}x reduction)`,
  );
  console.log(
    `Baseline (${getModelSpec(result.baselineModel).displayName}): ${(result.allFrontierBaseline.passRate * 100).toFixed(1)}% pass | $${result.allFrontierBaseline.costPer1kRuns.toFixed(2)}/1k | p95 ${result.allFrontierBaseline.p95LatencyMs}ms`,
  );
  console.log(
    `Optimal  (${result.optimalMix.label}): ${(result.optimalMix.passRate * 100).toFixed(1)}% pass | $${result.optimalMix.costPer1kRuns.toFixed(2)}/1k | p95 ${result.optimalMix.p95LatencyMs}ms | Savings: ${result.optimalMix.finOps.savingsPercent.toFixed(1)}% ($${result.optimalMix.finOps.monthlySavingsUsd.toFixed(2)}/mo at ${(monthlyRuns / 1000).toFixed(0)}k runs)`,
  );
  console.log('');
  console.log('Node Assignments & Sensitivity:');
  for (const s of result.sensitivitySummary) {
    const model = result.optimalMix.assignments[s.nodeId] ?? s.recommendedModel;
    console.log(
      `  - ${s.nodeName.padEnd(26)} [${s.classification.padEnd(20)}] drop=${(s.maxAccuracyDropOnFastModels * 100).toFixed(1)}pp -> ${model}`,
    );
  }

  if (typeof flags['out-n8n'] === 'string') {
    await writeTextFile(flags['out-n8n'], patch.patchedJson);
    console.log(`Wrote patched workflow: ${flags['out-n8n']}`);
  }
  if (typeof flags['out-report'] === 'string') {
    await writeTextFile(flags['out-report'], exportJsonReport(result, patch));
    console.log(`Wrote JSON report: ${flags['out-report']}`);
  }
  if (typeof flags['out-junit'] === 'string') {
    await writeTextFile(flags['out-junit'], exportJUnitXml(result));
    console.log(`Wrote JUnit XML: ${flags['out-junit']}`);
  }
  if (typeof flags['out-md'] === 'string') {
    await writeTextFile(flags['out-md'], exportMarkdownReport(result, patch));
    console.log(`Wrote Markdown report: ${flags['out-md']}`);
  }
  if (typeof flags['out-ts'] === 'string') {
    await writeTextFile(
      flags['out-ts'],
      exportTypeScriptRouter(graph, result.optimalMix.assignments, result.optimalMix.fallbackAssignments),
    );
    console.log(`Wrote TypeScript router: ${flags['out-ts']}`);
  }
  if (typeof flags['out-py'] === 'string') {
    await writeTextFile(
      flags['out-py'],
      exportPythonLangGraphRouter(graph, result.optimalMix.assignments, result.optimalMix.fallbackAssignments),
    );
    console.log(`Wrote Python LangGraph router: ${flags['out-py']}`);
  }
  if (typeof flags['out-litellm'] === 'string') {
    await writeTextFile(
      flags['out-litellm'],
      exportLiteLlmConfig(graph, result.optimalMix.assignments),
    );
    console.log(`Wrote LiteLLM YAML config: ${flags['out-litellm']}`);
  }

  if (!result.slaSatisfied) {
    console.error(
      `SLA breach: highest compliant accuracy ${(result.optimalMix.passRate * 100).toFixed(1)}% < ${(minAccuracy * 100).toFixed(1)}%`,
    );
    return 2;
  }
  return 0;
}

async function runPatchN8n(
  flags: Record<string, string | boolean>,
  maps: Record<string, string>,
): Promise<number> {
  const workflowPath = requireStringFlag(flags, 'workflow');
  const outPath = requireStringFlag(flags, 'out');
  const rawWorkflow = await readFile(resolve(workflowPath), 'utf8');
  const graph = parseWorkflow(rawWorkflow);

  let assignments: Record<string, string> = { ...maps };
  if (typeof flags.report === 'string') {
    const reportRaw = await readFile(resolve(flags.report), 'utf8');
    const report = JSON.parse(reportRaw) as FlowbenchReportDocument;
    assignments = {
      ...report.optimalMix.assignments,
      ...assignments,
    };
  }

  const patch = exportPatchedWorkflow(graph, assignments);
  await writeTextFile(outPath, patch.patchedJson);

  console.log(`Patched ${patch.diffs.length} node(s) -> ${outPath}`);
  for (const d of patch.diffs) {
    console.log(`  - ${d.patchTargetNodeName} (${d.fieldPath}): ${d.previousModel} -> ${d.nextModel}`);
  }
  return 0;
}

async function runReport(flags: Record<string, string | boolean>): Promise<number> {
  const inputPath = requireStringFlag(flags, 'input');
  const format = flags.format === 'junit' ? 'junit' : 'markdown';
  const raw = await readFile(resolve(inputPath), 'utf8');
  const doc = JSON.parse(raw) as FlowbenchReportDocument;

  let output: string;
  if (format === 'junit') {
    const slaPassed = doc.slaSatisfied;
    output = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<testsuites name="flowbench" tests="1" failures="${slaPassed ? 0 : 1}">`,
      `  <testsuite name="${doc.workflowName}" tests="1" failures="${slaPassed ? 0 : 1}">`,
      slaPassed
        ? `    <testcase classname="flowbench.sla" name="EndToEndAccuracySLA" time="${(doc.optimalMix.p95LatencyMs / 1000).toFixed(3)}" />`
        : `    <testcase classname="flowbench.sla" name="EndToEndAccuracySLA" time="${(doc.optimalMix.p95LatencyMs / 1000).toFixed(3)}"><failure message="Pass rate ${(doc.optimalMix.passRate * 100).toFixed(2)}% below SLA ${(doc.slaTarget * 100).toFixed(2)}%" /></testcase>`,
      '  </testsuite>',
      '</testsuites>',
      '',
    ].join('\n');
  } else {
    const lines = [
      `# flowbench Report: ${doc.workflowName}`,
      '',
      `- Dataset: \`${doc.datasetName}\``,
      `- Baseline (${doc.baseline.model}): ${(doc.baseline.passRate * 100).toFixed(1)}% pass, $${doc.baseline.costPer1kRuns.toFixed(2)}/1k`,
      `- Optimal (${doc.optimalMix.label}): ${(doc.optimalMix.passRate * 100).toFixed(1)}% pass, $${doc.optimalMix.costPer1kRuns.toFixed(2)}/1k (-${doc.optimalMix.finOps.savingsPercent.toFixed(1)}%)`,
      '',
    ];
    output = lines.join('\n');
  }

  if (typeof flags.out === 'string') {
    await writeTextFile(flags.out, output);
    console.log(`Wrote ${format} report to ${flags.out}`);
  } else {
    console.log(output);
  }
  return 0;
}

async function runInit(flags: Record<string, string | boolean>): Promise<number> {
  const baseDir = typeof flags.dir === 'string' ? resolve(flags.dir) : process.cwd();
  const config = {
    workflow: 'examples/ecommerce-refund/workflow.n8n.json',
    dataset: 'examples/ecommerce-refund/dataset.json',
    mode: 'replay',
    minAccuracy: 0.98,
    beamBudget: 24,
    monthlyRuns: 100000,
    outN8n: 'workflow.optimized.n8n.json',
    outReport: 'flowbench.report.json',
    outJunit: 'flowbench.junit.xml',
  };

  const ghAction = `name: flowbench SLA Gate

on:
  pull_request:
    paths:
      - "**/*.n8n.json"
      - "examples/**"

jobs:
  flowbench-sla:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
      - run: npm ci && npm run build:packages && npm run build:cli
      - run: |
          node apps/cli/dist/index.js optimize \\
            --workflow examples/ecommerce-refund/workflow.n8n.json \\
            --dataset examples/ecommerce-refund/dataset.json \\
            --min-accuracy 0.98 \\
            --out-junit flowbench.junit.xml
`;

  await writeTextFile(resolve(baseDir, 'flowbench.config.json'), JSON.stringify(config, null, 2));
  await writeTextFile(resolve(baseDir, '.github/workflows/flowbench-sla.yml'), ghAction);
  console.log(`Initialized flowbench.config.json and .github/workflows/flowbench-sla.yml in ${baseDir}`);
  return 0;
}

async function runSynth(flags: Record<string, string | boolean>): Promise<number> {
  const workflowPath = requireStringFlag(flags, 'workflow');
  const outPath = requireStringFlag(flags, 'out');
  const count =
    typeof flags.count === 'string' ? Math.max(5, Math.min(200, Number(flags.count))) : 30;
  const mode = flags.mode === 'live' ? 'live' : 'structural';
  const synthModel = typeof flags.model === 'string' ? flags.model : 'gpt-4o';

  const raw = await readFile(resolve(workflowPath), 'utf8');
  const graph = parseWorkflow(raw);

  // Extract template placeholder variables across all LLM nodes
  const inputVars = new Set<string>();
  for (const node of graph.llmNodes) {
    const matches = node.promptTemplate.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g);
    for (const m of matches) {
      if (m[1]) inputVars.add(m[1]);
    }
  }
  if (inputVars.size === 0) {
    inputVars.add('payload');
  }

  let liveInputs: Array<Record<string, unknown>> = [];
  if (mode === 'live') {
    const client = new LiveProviderClient({
      openai: process.env.OPENAI_API_KEY,
      anthropic: process.env.ANTHROPIC_API_KEY,
      google: process.env.GEMINI_API_KEY,
      groq: process.env.GROQ_API_KEY,
      deepseek: process.env.DEEPSEEK_API_KEY,
      ollamaBaseUrl: process.env.OLLAMA_HOST,
    });
    const resp = await client.complete({
      modelId: synthModel,
      systemPrompt:
        'Generate realistic test input payloads as a JSON object with key "cases" containing an array of input objects.',
      userPrompt: `Workflow: ${graph.name}\nNodes: ${graph.llmNodes.map((n) => `${n.name} (${n.role})`).join(', ')}\nInput fields: ${Array.from(inputVars).join(', ')}\nGenerate ${Math.min(count, 25)} diverse test cases including edge cases.`,
      maxTokens: 2048,
    });
    const parsedCases = resp.parsedJson?.cases;
    if (Array.isArray(parsedCases)) {
      liveInputs = parsedCases.filter(
        (c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object',
      );
    }
  }

  const cases: GoldenTestCase[] = [];
  for (let i = 0; i < count; i++) {
    const idx = i + 1;
    const baseInput = liveInputs[i % Math.max(1, liveInputs.length)] ?? {};
    const populatedInput: Record<string, unknown> = {};
    for (const v of inputVars) {
      populatedInput[v] = baseInput[v] ?? `${v}_sample_${idx}`;
    }

    const nodeSpecs: Record<string, CaseNodeSpec> = {};
    graph.llmNodes.forEach((node, pos) => {
      const prev = pos > 0 ? graph.llmNodes[pos - 1] : undefined;
      const baseIn =
        node.avgInputTokensHint ??
        Math.max(260, Math.round((node.systemPrompt.length + node.promptTemplate.length) * 0.6) + 220);
      const baseOut = node.avgOutputTokensHint ?? 120;

      const modelOutcomes: Record<string, RecordedModelOutcome> = {};
      for (const spec of MODEL_CATALOG) {
        const threshold = node.role === 'reasoner' ? 0.85 : 0.72;
        const cap =
          node.role === 'reasoner'
            ? spec.reasoningStrength
            : spec.instructionStrength * 0.7 + spec.reasoningStrength * 0.3;
        const deterministic = (((idx * 37 + pos * 19 + spec.id.length) % 100) / 100);
        const fail = deterministic < Math.max(0, (threshold - cap) * 0.8);

        modelOutcomes[spec.id] = {
          output: {
            [`${node.id}_ok`]: !fail,
            status: fail ? 'degraded' : 'verified',
          },
          schemaValid: !fail || node.role !== 'extractor',
          inputTokens: baseIn + (idx % 25),
          outputTokens: baseOut + (idx % 15),
          latencyMs: Math.round(spec.baseLatencyMs + baseOut * spec.msPerOutputToken),
          failureReason: fail
            ? `${node.name} failed structural check under ${spec.displayName}`
            : undefined,
        };
      }

      nodeSpecs[node.id] = {
        dependsOnNodes: prev ? [prev.id] : undefined,
        modelOutcomes,
      };
    });

    const lastNode = graph.llmNodes[graph.llmNodes.length - 1];
    cases.push({
      id: `synth-${String(idx).padStart(2, '0')}`,
      label: `${graph.name} Case #${idx}`,
      category: idx % 5 === 0 ? 'edge_case' : 'standard',
      input: populatedInput,
      assertions: lastNode
        ? [
            {
              id: 'terminal_ok',
              description: `Node ${lastNode.name} succeeds without cascade failure`,
              path: `${lastNode.id}_ok`,
              operator: 'equals',
              expected: true,
            },
          ]
        : [],
      nodeSpecs,
    });
  }

  const dataset: GoldenDataset = {
    id: `synth-${Date.now()}`,
    name: `${graph.name} (Synthesized ${count} Cases)`,
    domain: graph.format === 'n8n' ? 'n8n Automation' : 'LangGraph Pipeline',
    description: `Golden evaluation dataset synthesized via flowbench synth (${mode} mode).`,
    baselineModel: graph.llmNodes[0]?.currentModel || 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };

  await writeTextFile(outPath, JSON.stringify(dataset, null, 2));
  console.log(`Synthesized ${cases.length} golden cases (${mode} mode) -> ${outPath}`);
  return 0;
}

async function main(): Promise<void> {
  const { command, flags, maps } = parseCliArgs(process.argv);
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exit(0);
  }

  let code = 0;
  switch (command) {
    case 'analyze':
      code = await runAnalyze(flags);
      break;
    case 'optimize':
      code = await runOptimize(flags);
      break;
    case 'patch-n8n':
      code = await runPatchN8n(flags, maps);
      break;
    case 'synth':
      code = await runSynth(flags);
      break;
    case 'report':
      code = await runReport(flags);
      break;
    case 'init':
      code = await runInit(flags);
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      code = 1;
  }

  process.exit(code);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
});
