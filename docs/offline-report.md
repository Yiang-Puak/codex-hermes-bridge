# 离线运行检查

从源码检出执行 `npm ci` 和 `npm run demo:report`，在浏览器打开 `demo-output/hermes-run-report.html`。报告本身没有外部资源，不用本地服务，不调用模型，也不上传任何结果。`npm run demo:offline` 仍输出原版 JSON。

## 如何核对

1. 默认打开第一个异常任务；点选时间线中的成功行，可以核对选中任务的 Git 证据和执行阶段。
2. 过滤「仅异常」可以只看异常行。小屏选中任务后定位到详情，「返回任务列表」可回到时间线。
3. 本场景的模型 Worker 是模拟的；实际调度中一个 Worker 预设为失败。退出码来自该模拟 Worker，里程碑、耗时、并发峰值、独立工作树，以及 `git status` 来自真实执行。耗时不是模型性能基准。
4. Git 证据显示实际记录的文件和内容，可展开查看原始状态。原始工作区与独立工作树分别核对；失败不代表其他 Worker 没有产物。

## 为什么采用列表与详情

[GitHub Actions 运行日志](https://docs.github.com/en/actions/how-tos/monitor-workflows/use-workflow-run-logs)让人从任务直接定位日志，并优先展开失败阶段。[Buildkite Waterfall](https://buildkite.com/docs/pipelines/insights/waterfall)把任务耗时和依赖放在主视野。这里首先要快速确认异常和 Git 状态，因此让列表与详情并置，并把实测横向时间条保留在每个任务行内。移动端保留同样的选择方式，把任务详情放在列表后，点选即可定位。

报告不重现内容以外的后台状态。没有可用脚本时，所有任务详情仍可通过原生锚点阅读。
