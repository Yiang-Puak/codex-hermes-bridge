import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { runOfflineTeamDemo } from "./offline-team.js";

type Run = Awaited<ReturnType<typeof runOfflineTeamDemo>>;
type Task = Run["capture"]["timeline"][number];

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: unknown): string => String(value).replace(/[&<>"']/g, (character) => entities[character]!);
const issue = (task: Task): boolean => task.status !== "completed";
const offset = (timestamp: string, start: number): number => Math.max(0, Date.parse(timestamp) - start);
const labels: Record<Task["status"], string> = {
  prepared: "已准备", running: "执行中", completed: "成功", failed: "失败", timed_out: "超时",
  budget_exhausted: "预算耗尽", routing_failed: "路由失败", policy_violation: "策略拒绝",
  invalid_result: "结果无效", blocked: "已阻止", cancelled: "已取消"
};
const stages: Record<string, string> = {
  validated: "核对任务与工作区", routed: "选定 Worker", evidence_before: "采集执行前 Git 状态",
  worktree_created: "创建独立工作树", worker_started: "启动模拟 Worker", worker_finished: "模拟 Worker 退出",
  evidence_after: "采集执行后 Git 状态", completed: "记录任务结果", failed: "记录异常", timed_out: "模拟 Worker 超时"
};

function timing(task: Task, start: number) {
  const from = offset(task.startedAt, start);
  const to = Math.max(from, offset(task.finishedAt, start));
  return { from, to, elapsed: to - from };
}

function taskRow(task: Task, index: number, selected: number, start: number, scale: number): string {
  const { from, to, elapsed } = timing(task, start);
  return `<li data-result="${issue(task) ? "issue" : "ok"}">
    <a class="task-link ${issue(task) ? "issue" : "ok"}" href="#task-${index}" data-task="${index}"${index === selected ? ' aria-current="true"' : ""}>
      <span class="task-name"><span class="task-symbol" aria-hidden="true">${issue(task) ? "×" : "✓"}</span><code>${escape(task.id)}</code></span>
      <span class="task-state">${labels[task.status]}</span>
      <span class="track" aria-hidden="true"><span style="--start:${(from / scale * 100).toFixed(2)}%;--span:${(elapsed / scale * 100).toFixed(2)}%"></span></span>
      <span class="task-time">${elapsed} ms</span><span class="sr-only">，从 +${from} 至 +${to} 毫秒</span>
    </a>
  </li>`;
}

function taskDetail(task: Task, index: number, start: number, workspaceMode: string): string {
  const { from, elapsed } = timing(task, start);
  const fileCount = task.evidence.changedFiles.length;
  const stateText = [task.evidence.statusAfter.join("\n"), task.evidence.diffStat].filter(Boolean).join("\n");
  const rows = task.progress.map(({ stage, at }) => {
    const exit = stage === "worker_finished" && task.exitCode !== null
      ? `<code class="event-exit">exit ${task.exitCode}</code>` : "";
    return `<li><code class="event-time">+${offset(at, start)} ms</code><span>${escape(stages[stage] ?? stage)}</span>${exit}</li>`;
  }).join("");
  return `<article id="task-${index}" class="task-detail" data-detail="${index}" aria-labelledby="task-title-${index}">
    <div class="detail-heading"><h2 id="task-title-${index}" tabindex="-1"><code>${escape(task.id)}</code></h2></div>
    <p class="task-meta"><span>+${from} ms 开始</span><span>${elapsed} ms</span><span>${workspaceMode === "worktree" ? "独立工作树" : "共享工作区"}</span></p>
    <div class="diagnosis ${issue(task) ? "issue" : "ok"}">
      <span>模拟 Worker</span><strong>${task.exitCode === null ? "无退出码" : `退出码 <code>${task.exitCode}</code>`}</strong>
    </div>
    <section class="detail-section" aria-labelledby="git-title-${index}">
      <div class="detail-section-head"><h3 id="git-title-${index}">Git 证据</h3><span>${fileCount} 个变更文件</span></div>
      ${fileCount ? `<ul class="changed-files">${task.evidence.changedFiles.map((path) => `<li>
        <code>${escape(path)}</code>${path === "result.txt" && task.evidence.marker !== null
          ? `<span class="marker">文件内容：<code>${escape(task.evidence.marker)}</code></span>` : ""}
      </li>`).join("")}</ul>` : `<p class="git-empty">工作树无变化</p>`}
      ${stateText ? `<details class="raw-state"><summary>查看 Git 原始状态</summary><pre class="git-state">${escape(stateText)}</pre></details>` : ""}
      ${task.evidence.outOfScopeChanges.length ? `<p class="scope-issue">${task.evidence.outOfScopeChanges.length} 项超出任务范围</p>` : ""}
    </section>
    <section class="detail-section" aria-labelledby="events-title-${index}">
      <div class="detail-section-head"><h3 id="events-title-${index}">执行阶段</h3><span>相对运行开始</span></div>
      ${rows ? `<ol class="event-list">${rows}</ol>` : '<p class="git-empty">未记录执行阶段</p>'}
    </section>
    <a href="#jobs" class="return-link">↑ 返回任务列表</a>
  </article>`;
}

export async function renderOfflineTeamReport(run: Run): Promise<string> {
  const [css, script] = await Promise.all([
    readFile(new URL("./offline-team-report.css", import.meta.url), "utf8"),
    readFile(new URL("./offline-team-report.client.js", import.meta.url), "utf8")
  ]);
  const hash = createHash("sha256").update(script, "utf8").digest("base64");
  const { timeline, capturedAt, runId, elapsedMs } = run.capture;
  const start = Date.parse(capturedAt);
  const scale = Math.max(1, elapsedMs, ...timeline.map((task) => timing(task, start).to));
  const failures = timeline.filter(issue);
  const defaultTask = Math.max(0, timeline.findIndex(issue));
  const successCount = timeline.length - failures.length;
  const status = { completed: "全部完成", partial: "部分完成", failed: "运行失败" }[run.status];
  const detailOrder = timeline.length ? [defaultTask, ...timeline.map((_, index) => index).filter((index) => index !== defaultTask)] : [];

  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<title>Hermes Bridge · 运行检查</title><style>${css}</style>
</head><body>
<header class="topbar"><div class="frame"><strong class="brand">Hermes Bridge</strong><span class="report-mode">离线报告 <span>·</span> 模拟 Worker / 真实调度与 Git</span></div></header>
<main class="frame">
  <header class="run-header">
    <div><div class="run-title"><h1>运行检查</h1><span class="state ${run.status === "completed" ? "ok" : "issue"}">${status}</span></div>
      <p class="run-id"><code title="${escape(runId)}">#${escape(runId.slice(0,8))}</code><time datetime="${escape(capturedAt)}">${escape(capturedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC"))}</time></p></div>
    <div class="run-total"><span>调度总耗时</span><strong>${elapsedMs}<small> ms</small></strong></div>
  </header>
  <dl class="run-facts">
    <div><dt>成功任务</dt><dd>${successCount}<span> / ${timeline.length}</span>${failures.length ? `<small class="error-note">${failures.length} 个异常</small>` : ""}</dd></div>
    <div><dt>并发峰值 / 上限</dt><dd>${run.observedParallel}<span> / ${run.maxParallel}</span></dd></div>
    <div><dt>独立工作树</dt><dd>${run.distinctExternalWorktrees}</dd></div>
    <div><dt>原工作区</dt><dd class="${run.originalWorkspaceClean ? "ok" : "issue"}">${run.originalWorkspaceClean ? "干净" : "有改动"}</dd></div>
  </dl>
  <div class="review">
    <section class="jobs" aria-labelledby="jobs">
      <div class="jobs-header"><h2 id="jobs" tabindex="-1">任务时间线</h2>
        <div class="filter" aria-label="筛选任务" hidden>
          <button type="button" data-filter="all" aria-pressed="true">全部 ${timeline.length}</button>
          <button type="button" data-filter="issues" aria-pressed="false">仅异常 ${failures.length}</button>
        </div>
      </div>
      <p class="sr-only" id="filter-status" aria-live="polite"></p>
      <div class="timeline-head" aria-hidden="true"><span>任务</span><span>结果</span><span class="scale"><span>0</span><span>${Math.round(scale / 2)}</span><span>${scale} ms</span></span><span>耗时</span></div>
      <ul class="tasks">${timeline.map((task, index) => taskRow(task, index, defaultTask, start, scale)).join("")}</ul>
      <p class="empty-results" id="no-issues" ${timeline.length ? "hidden" : ""}>${timeline.length ? "没有异常任务" : "没有任务记录"}</p>
    </section>
    <section class="details" aria-label="所选任务" data-default="${defaultTask}">
      ${detailOrder.map((index) => taskDetail(timeline[index]!, index, start, run.tasks[index]?.workspaceMode ?? "shared")).join("")}
      <p class="empty-selection" id="no-selection" ${timeline.length ? "hidden" : ""}>没有任务可检查。</p>
    </section>
  </div>
  <footer><span>本地复现</span> <code>npm run demo:report</code></footer>
</main>
<script>${script}</script></body></html>`;
}
