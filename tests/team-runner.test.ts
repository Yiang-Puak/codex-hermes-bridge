import { rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { runCommand } from "../src/command.js";
import { BridgeConfigSchema } from "../src/types.js";
import { HermesCliProvider } from "../src/providers/hermes-cli.js";
import type { HermesRuntime, RuntimeCommand, RuntimeResult } from "../src/runtime/runtime.js";
import { runTeam } from "../src/execution/team-runner.js";
import { config, createFixture, ParallelFakeRuntime, runOfflineTeamDemo, task } from "./fixtures/offline-team.js";

class FailFastRuntime implements HermesRuntime {
  readonly kind = "direct" as const;
  readonly runs: string[] = [];

  async run(command: RuntimeCommand): Promise<RuntimeResult> {
    if (command.args.includes("--help")) {
      return { stdout: "usage: hermes chat --query QUERY", stderr: "", exitCode: 0, timedOut: false, runtime: "direct", command: "fake-hermes", args: command.args };
    }
    if (command.args.includes("sessions") && command.args.includes("export")) {
      return { stdout: JSON.stringify({ input_tokens: 1, output_tokens: 1 }), stderr: "", exitCode: 0, timedOut: false, runtime: "direct", command: "fake-hermes", args: command.args };
    }
    const profile = command.args[command.args.indexOf("-p") + 1] ?? "unknown";
    this.runs.push(profile);
    if (profile === "fail") {
      return { stdout: "", stderr: "failed", exitCode: 1, timedOut: false, runtime: "direct", command: "fake-hermes", args: command.args };
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { stdout: `completed ${profile}`, stderr: "", exitCode: 0, timedOut: false, runtime: "direct", command: "fake-hermes", args: command.args };
  }
}

describe("runTeam", () => {
  it("bounds parallel writes, isolates worktrees, and keeps failed results", async () => {
    const report = await runOfflineTeamDemo();

    expect(report.status).toBe("partial");
    expect(report.simulatedUsage).toMatchObject({ measuredWorkers: 3, totalWorkers: 3, totalTokens: 45, apiCalls: 6 });
    expect(report.maxParallel).toBe(2);
    expect(report.observedParallel).toBeGreaterThan(0);
    expect(report.observedParallel).toBeLessThanOrEqual(2);
    expect(report.distinctExternalWorktrees).toBe(3);
    expect(report.originalWorkspaceClean).toBe(true);
    expect(report.tasks).toEqual([
      { id: "alpha", status: "completed", workspaceMode: "worktree", changedFiles: ["result.txt"] },
      { id: "fail", status: "failed", workspaceMode: "worktree", changedFiles: [] },
      { id: "beta", status: "completed", workspaceMode: "worktree", changedFiles: ["result.txt"] }
    ]);
  });

  it("rejects duplicate task IDs before starting workers", async () => {
    const root = await createFixture();
    try {
      const bridgeConfig = config();
      const result = await runTeam(bridgeConfig, {
        team: "default",
        mode: "parallel",
        tasks: [
          { id: "same", worker: "alpha", cwd: root, task: task("same") },
          { id: "same", worker: "beta", cwd: root, task: task("same") }
        ]
      }, new HermesCliProvider(bridgeConfig, new ParallelFakeRuntime()));

      expect(result.status).toBe("failed");
      expect(result.results).toEqual([]);
      expect(result.errors[0]).toContain("Duplicate task IDs");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a missing top-level task ID before starting workers", async () => {
    const root = await createFixture();
    try {
      const bridgeConfig = config();
      const result = await runTeam(bridgeConfig, {
        team: "default",
        mode: "parallel",
        tasks: [{ worker: "alpha", cwd: root, task: task("nested-only") } as never]
      }, new HermesCliProvider(bridgeConfig, new ParallelFakeRuntime()));

      expect(result.status).toBe("failed");
      expect(result.results).toEqual([]);
      expect(result.errors).toEqual(["Task at index 0 is missing a non-empty top-level id."]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stops queued tasks after the first failure when failFast is enabled", async () => {
    const root = await createFixture();
    const runtime = new FailFastRuntime();
    const bridgeConfig = BridgeConfigSchema.parse({
      ...config(),
      execution: { ...config().execution, maxParallel: 1, failFast: true }
    });
    const worktrees: string[] = [];
    try {
      const result = await runTeam(bridgeConfig, {
        team: "default",
        mode: "parallel",
        tasks: ["fail", "alpha", "beta"].map((worker) => ({ id: worker, worker, cwd: root, task: task(worker) }))
      }, new HermesCliProvider(bridgeConfig, runtime));
      worktrees.push(...result.results.map((item) => item.workspace.worktreePath).filter((value): value is string => Boolean(value)));
      expect(runtime.runs).toEqual(["fail"]);
      expect(result.results.map((item) => item.status)).toEqual(["failed", "blocked", "blocked"]);
      expect(result.results[1]?.errors[0]).toContain("failFast");
    } finally {
      for (const worktree of worktrees) await runCommand("git", ["-C", root, "worktree", "remove", "--force", worktree], { timeoutMs: 10_000 });
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects dependent tasks before starting any worker", async () => {
    const root = await createFixture();
    const runtime = new FailFastRuntime();
    try {
      const bridgeConfig = config();
      const result = await runTeam(bridgeConfig, {
        team: "default",
        mode: "parallel",
        tasks: [{ id: "dependent", worker: "alpha", cwd: root, task: { ...task("dependent"), dependsOn: ["first"] } }]
      }, new HermesCliProvider(bridgeConfig, runtime));
      expect(result.status).toBe("failed");
      expect(result.results).toEqual([]);
      expect(runtime.runs).toEqual([]);
      expect(result.errors[0]).toContain("dependsOn");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
