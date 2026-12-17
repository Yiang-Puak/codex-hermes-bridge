import { expect, it } from "vitest";
import { runOfflineTeamDemo } from "./fixtures/offline-team.js";
import { renderOfflineTeamReport } from "./fixtures/offline-team-report.js";

it("exports real evidence with escaped text, no external URL and no simulated usage figures", async () => {
  const run = await runOfflineTeamDemo();
  expect(run.capture.elapsedMs).toBeGreaterThan(0);
  expect(run.capture.timeline.map((task) => task.exitCode)).toEqual([0, 1, 0]);
  expect(run.capture.timeline.map((task) => task.evidence.marker)).toEqual(["alpha", null, "beta"]);
  const [first] = run.capture.timeline;
  if (!first) throw new Error("Missing fixture result");
  first.evidence.marker = '<img src=x onerror="test">';
  const html = await renderOfflineTeamReport(run);
  expect(html).toContain("&lt;img src=x onerror=&quot;test&quot;&gt;");
  expect(html).not.toContain("<img src=x");
  expect(html).not.toMatch(/https?:\/\//);
  expect(html).not.toContain("totalTokens");
  expect(html).toContain("default-src 'none'");
  expect(html).toContain("result.txt");
});

it("selects the first abnormal task and renders sensible success-only and empty fallbacks", async () => {
  const run = await runOfflineTeamDemo();
  const original = await renderOfflineTeamReport(run);
  expect(original).toContain('data-default="1"');
  expect(original).toContain('data-task="1" aria-current="true"');
  expect(original).toContain("仅异常 1");

  const successOnly = await renderOfflineTeamReport({
    ...run,
    status: "completed",
    capture: { ...run.capture, timeline: run.capture.timeline.filter((task) => task.status === "completed") },
    tasks: run.tasks.filter((task) => task.status === "completed")
  });
  expect(successOnly).toContain('data-task="0" aria-current="true"');
  expect(successOnly).toContain("全部完成");
  expect(successOnly).toContain("仅异常 0");

  const noTasks = await renderOfflineTeamReport({ ...run, tasks: [], capture: { ...run.capture, timeline: [] } });
  expect(noTasks).toContain("没有任务记录");
  expect(noTasks).toContain("没有任务可检查");
});
