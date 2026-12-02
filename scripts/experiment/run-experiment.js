/* eslint-disable no-console */
/**
 * TCC – Mitigação de Flaky Tests em Automação E2E
 *
 * Executa a suíte de UI N vezes em um cenário experimental e grava um JSON por execução
 * em experiment-results/. Requer a aplicação rodando (yarn start:ci ou yarn dev).
 *
 * Uso:
 *   node scripts/experiment/run-experiment.js --scenario fault --runs 5
 *
 * Opções:
 *   --scenario  baseline | fault | refactored   (padrão: baseline)
 *   --runs      número de repetições              (padrão: 1)
 *   --run-id    rótulo inicial da repetição       (padrão: 1; usado pelo CI, uma execução por job)
 *   --label     rótulo da configuração de hardware (padrão: "local")
 *   --spec      glob dos specs                      (padrão: cypress/tests/ui/*.spec.ts; ui-refactored/ no cenário refactored)
 *   --order     shuffle | fixed                    (padrão: shuffle; ordem dos specs a cada execução)
 *   --seed      semente do embaralhamento          (padrão: número da execução)
 *   --browser   navegador                           (padrão: electron)
 *   --out       diretório de saída                  (padrão: experiment-results)
 */
const fs = require("fs");
const path = require("path");
const cypress = require("cypress");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const scenario = args.scenario || "baseline";
const runs = Number(args.runs || 1);
const firstRunId = Number(args["run-id"] || 1);
const label = args.label || "local";
// O cenário refactored roda a versão refatorada da suíte (mesmos 58 testes, com os que
// dependiam do seed reescritos para criar os próprios dados via API).
const defaultSpecDir = scenario === "refactored" ? "ui-refactored" : "ui";
// Ordem dos specs: "shuffle" (padrão) embaralha a cada execução, simulando a distribuição
// variável de specs em um CI paralelo; "fixed" usa a ordem alfabética. A semente padrão é o
// número da execução, então a execução #k usa a mesma ordem em todos os cenários e perfis
// de hardware (comparação pareada).
const order = args.order || "shuffle";
const browser = args.browser || "electron";
const outDir = path.resolve(args.out || "experiment-results");

// Etapa complementar (assincronismo): cada cenário roda só o spec de paginação correspondente,
// em cypress/tests/async/, com o gerenciamento de estado do baseline (reseed).
const PAGINATION_SCENARIOS = ["pagination-original", "pagination-fixed"];

if (!["baseline", "fault", "refactored", ...PAGINATION_SCENARIOS].includes(scenario)) {
  console.error(`Cenário inválido: ${scenario}`);
  process.exit(2);
}
if (!["shuffle", "fixed"].includes(order)) {
  console.error(`Ordem inválida: ${order}`);
  process.exit(2);
}

// PRNG determinístico (mulberry32) para que a ordem de cada execução seja reproduzível.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, seed) {
  const rand = mulberry32(seed);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Lista de specs da execução. Com --spec, o glob é repassado ao Cypress como está (sem embaralhar).
function specsFor(seed) {
  if (args.spec) return { spec: args.spec, specOrder: null };
  if (PAGINATION_SCENARIOS.includes(scenario)) {
    return { spec: `cypress/tests/async/${scenario}.spec.ts`, specOrder: null };
  }
  const dir = path.join("cypress", "tests", defaultSpecDir);
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".spec.ts"))
    .sort();
  const ordered = order === "shuffle" ? shuffled(files, seed) : files;
  return { spec: ordered.map((f) => `${dir}/${f}`.replace(/\\/g, "/")), specOrder: ordered };
}

fs.mkdirSync(outDir, { recursive: true });

// Lido pelo cypress.config.ts no processo filho do Cypress.
process.env.TEST_SCENARIO = scenario;
process.env.TEST_RETRIES = "0";

async function main() {
  for (let i = 0; i < runs; i++) {
    const runId = firstRunId + i;
    const seed = Number(args.seed || runId) + i * (args.seed ? 1 : 0);
    const { spec, specOrder } = specsFor(seed);
    console.log(`\n=== Cenário ${scenario} | ${label} | execução ${runId} ===`);
    if (specOrder) console.log(`Ordem dos specs (${order}, semente ${seed}): ${specOrder.join(" → ")}`);

    const startedAt = new Date();
    const results = await cypress.run({
      browser,
      spec,
      config: { video: false, screenshotOnRunFailure: false },
    });
    const wallClockMs = Date.now() - startedAt.getTime();

    if (results.status === "failed") {
      // O Cypress nem conseguiu executar (ex.: app fora do ar). Não é um resultado de teste.
      console.error(`Falha ao executar o Cypress: ${results.message}`);
      process.exitCode = 1;
      continue;
    }

    const tests = [];
    for (const run of results.runs) {
      for (const test of run.tests) {
        tests.push({
          spec: run.spec.relative,
          title: test.title.join(" > "),
          state: test.state, // passed | failed | pending | skipped
          attempts: (test.attempts || []).length,
          duration: test.duration,
        });
      }
    }

    const record = {
      scenario,
      label,
      runId,
      order,
      seed: specOrder ? seed : null,
      specOrder,
      startedAt: startedAt.toISOString(),
      wallClockMs,
      cypressDurationMs: results.totalDuration,
      totals: {
        tests: results.totalTests,
        passed: results.totalPassed,
        failed: results.totalFailed,
        pending: results.totalPending,
        skipped: results.totalSkipped,
      },
      tests,
    };

    const file = path.join(outDir, `${scenario}__${label}__run${String(runId).padStart(3, "0")}.json`);
    fs.writeFileSync(file, JSON.stringify(record, null, 2));
    console.log(
      `→ ${file} (passed ${record.totals.passed}, failed ${record.totals.failed}, ${(
        wallClockMs / 1000
      ).toFixed(1)}s)`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
