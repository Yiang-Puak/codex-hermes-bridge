import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { runCommand } from "../../src/command.js";
import { runTeam } from "../../src/execution/team-runner.js";
import { HermesCliProvider } from "../../src/providers/hermes-cli.js";
import type { HermesRuntime, RuntimeCommand, RuntimeResult } from "../../src/runtime/runtime.js";
import { BridgeConfigSchema } from "../../src/types.js";

export class ParallelFakeRuntime implements HermesRuntime {
  readonly kind = "direct" as const;
  active = 0;
  maximum = 0;

  async run(command: RuntimeCommand): Promise<RuntimeResult> {
    if (command.args.includes("--help")) {
      return {
        stdout: "usage: hermes chat --query QUERY",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        runtime: "direct",
        command: "fake-hermes",
        args: command.args
      };
    }
    if (command.args.includes("sessions") && command.args.includes("export")) {
      return {
        stdout: JSON.stringify({ input_tokens: 10, output_tokens: 5, api_call_count: 2, tool_call_count: 1 }),
        stderr: "",
        exitCode: 0,
        timedOut: false,
        runtime: "direct",
        command: "fake-hermes",
        args: command.args
      };
    }
    this.active += 1;
    this.maximum = Math.max(this.maximum, this.active);
    const profile = command.args[command.args.indexOf("-p") + 1] ?? "unknown";
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (profile !== "fail") {
        if (!command.cwd) throw new Error("Missing demo worktree.");
        await writeFile(join(command.cwd, "result.txt"), `${profile}\n`, "utf8");
      }
    } finally {
      this.active -= 1;
    }
    return {
      stdout: profile === "fail" ? "" : `completed ${profile}`,
      stderr: `${profile === "fail" ? "fake failure\n" : ""}session_id: ${profile}`,
      exitCode: profile === "fail" ? 1 : 0,
      timedOut: false,
      runtime: "direct",
      command: "fake-hermes",
      args: command.args
    };
  }
}

export const task = (id: string) => ({
  id,
  objective: "Write the result marker.",
  context: "Independent fake worker task.",
  requirements: ["Write result.txt in the assigned workspace."],
  scope: { allowedPaths: ["result.txt"], forbiddenPaths: [] },
  acceptanceCriteria: ["The result marker exists."],
  validation: ["Read result.txt."]
});

export async function createFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "chb-team-"));
  try {
    await writeFile(join(root, "README.md"), "fixture\n", "utf8");
    for (const args of [
      ["init", "-q", "--template="],
      ["config", "user.email", "team-test@example.invalid"],
      ["config", "user.name", "Team Test"],
      ["config", "core.hooksPath", ".git/hooks"],
      ["add", "."],
      ["-c", "commit.gpgsign=false", "commit", "-qm", "fixture"]
    ]) {
      const result = await runCommand("git", ["-C", root, ...args], { timeoutMs: 10_000 });
      if (result.exitCode !== 0) throw new Error(result.stderr);
    }
    return root;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

export function config() {
  return BridgeConfigSchema.parse({
    hermes: { runtime: "direct", command: "fake-hermes", queryMode: "auto" },
    providers: { local: { hermesProvider: "local" } },
    models: { fixture: { provider: "local", model: "fixture/model" } },
    workers: {
      alpha: { profile: "alpha", model: "fixture", role: "implementation", sideEffectPolicy: "local_files_allowed" },
      fail: { profile: "fail", model: "fixture", role: "implementation", sideEffectPolicy: "local_files_allowed" },
      beta: { profile: "beta", model: "fixture", role: "implementation", sideEffectPolicy: "local_files_allowed" }
    },
    teams: { default: { roles: { alpha: "alpha", fail: "fail", beta: "beta" }, maxParallel: 2 } },
    execution: { maxParallel: 2, parallelWriteWorkspaceMode: "worktree", collectGitEvidence: true }
  });
}


/** One scenario shared by the interview demo and regression test. Only the model runtime is simulated. */
export async function runOfflineTeamDemo() {
  const root = await createFixture();
  const runtime = new ParallelFakeRuntime();
  const bridgeConfig = config();
  const provider = new HermesCliProvider(bridgeConfig, runtime);
  const requests = ["alpha", "fail", "beta"].map((worker) => ({
    id: worker,
    worker,
    cwd: root,
    task: task(worker)
  }));
  const worktrees: string[] = [];
  try {
    const capturedAt = new Date().toISOString();
    const start = performance.now();
    const result = await runTeam(bridgeConfig, { team: "default", mode: "parallel", tasks: requests }, provider);
    const elapsedMs = Math.round(performance.now() - start);
    worktrees.push(...result.results.flatMap((item) => item.workspace.worktreePath ?? []));
    const status = await runCommand("git", ["-C", root, "status", "--porcelain=v1"], { timeoutMs: 10_000 });
    if (status.exitCode !== 0) throw new Error(status.stderr || "Failed to read fixture Git status.");
    const timeline = await Promise.all(result.results.map(async (item) => {
      const worktree = item.workspace.worktreePath;
      const marker = worktree && item.evidence.changedFiles.includes("result.txt")
        ? (await readFile(join(worktree, "result.txt"), "utf8")).trimEnd()
        : null;
      return {
        id: item.taskId,
        status: item.status,
        startedAt: item.startedAt,
        finishedAt: item.finishedAt,
        exitCode: item.runtime.exitCode,
        progress: item.progress.map(({ stage, at }) => ({ stage, at })),
        evidence: {
          changedFiles: item.evidence.changedFiles,
          diffStat: item.evidence.diffStat,
          statusAfter: item.evidence.statusAfter,
          outOfScopeChanges: item.evidence.outOfScopeChanges,
          marker
        }
      };
    }));
    return {
      mode: "simulated-model-real-git",
      capture: { runId: result.runId, capturedAt, elapsedMs, timeline },
      status: result.status,
      simulatedUsage: result.usage,
      maxParallel: result.maxParallel,
      observedParallel: runtime.maximum,
      distinctExternalWorktrees: new Set(worktrees.filter((path) => relative(root, path).startsWith(".."))).size,
      originalWorkspaceClean: status.stdout.trim() === "",
      tasks: result.results.map((item) => ({
        id: item.taskId,
        status: item.status,
        workspaceMode: item.workspace.mode,
        changedFiles: item.evidence.changedFiles
      }))
    };
  } finally {
    try {
      for (const worktree of worktrees) {
        const cleanup = await runCommand("git", ["-C", root, "worktree", "remove", "--force", worktree], {
          timeoutMs: 10_000
        });
        if (cleanup.exitCode !== 0) throw new Error(cleanup.stderr || "Could not remove demo worktree.");
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}
