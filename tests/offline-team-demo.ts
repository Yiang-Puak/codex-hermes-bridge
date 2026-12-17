import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runOfflineTeamDemo } from "./fixtures/offline-team.js";
import { renderOfflineTeamReport } from "./fixtures/offline-team-report.js";

const run = await runOfflineTeamDemo();
const { simulatedUsage: _, capture: _capture, ...report } = run;
const pass =
  report.status === "partial" &&
  report.tasks.map((task) => task.status).join(",") === "completed,failed,completed" &&
  report.observedParallel >= 1 && report.observedParallel <= report.maxParallel &&
  report.distinctExternalWorktrees === report.tasks.length &&
  report.originalWorkspaceClean;

if (!pass || !process.argv.includes("--report")) {
  console.log(JSON.stringify(report, null, 2));
  if (!pass) process.exitCode = 1;
} else {
  const directory = join(process.cwd(), "demo-output");
  const output = join(directory, "hermes-run-report.html");
  await mkdir(directory, { recursive: true });
  await writeFile(output, await renderOfflineTeamReport(run), "utf8");
  console.log("Report written: demo-output/hermes-run-report.html");
}
