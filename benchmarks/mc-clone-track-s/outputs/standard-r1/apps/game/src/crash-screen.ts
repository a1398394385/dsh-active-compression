import { renderText, type ErrorReport } from "@mc/core";

export interface CrashScreenHandle {
  element: HTMLDivElement;
  show(report: ErrorReport): void;
}

export function createCrashScreen(): CrashScreenHandle {
  const element = document.createElement("div");
  element.id = "crash-screen";
  element.style.cssText =
    "position:fixed;inset:0;z-index:30;display:none;flex-direction:column;gap:12px;padding:24px;" +
    "background:rgba(16,20,24,0.97);color:#f0f4f8;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow:auto;";
  const title = document.createElement("h1");
  title.textContent = "游戏崩溃（CrashHandler）";
  title.style.cssText = "margin:0;font-size:20px;color:#ff8a80;";
  const guide = document.createElement("div");
  guide.textContent = "恢复指引：请点击导出世界快照保存诊断信息，然后重新加载页面恢复游戏。";
  const reportEl = document.createElement("pre");
  reportEl.id = "crash-report";
  reportEl.style.cssText = "white-space:pre-wrap;margin:0;";
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:12px;";
  const exportBtn = document.createElement("button");
  exportBtn.id = "crash-export";
  exportBtn.textContent = "导出世界快照";
  const reloadBtn = document.createElement("button");
  reloadBtn.id = "crash-reload";
  reloadBtn.textContent = "重新加载页面";
  let currentReport: ErrorReport | null = null;

  exportBtn.addEventListener("click", () => {
    if (!currentReport) return;
    const blob = new Blob([JSON.stringify(currentReport.snapshot, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "mc-world-snapshot.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  });
  reloadBtn.addEventListener("click", () => window.location.reload());

  actions.append(exportBtn, reloadBtn);
  element.append(title, guide, reportEl, actions);
  document.body.appendChild(element);

  return {
    element,
    show(report: ErrorReport): void {
      currentReport = report;
      reportEl.textContent = renderText(report);
      element.style.display = "flex";
    },
  };
}

