export interface ProfilerPanelData {
  fps: number;
  frameMs: number;
  p95Ms: number;
  frames: number;
  chunks: number;
  entities: number;
  meshQueue: number;
  memoryMB: number;
}

export interface ProfilerPanel {
  element: HTMLDivElement;
  update(data: ProfilerPanelData): void;
}

export function createProfilerPanel(): ProfilerPanel {
  const element = document.createElement("div");
  element.id = "profiler-panel";
  element.style.cssText =
    "position:fixed;left:12px;bottom:12px;z-index:20;display:flex;flex-direction:column;gap:2px;" +
    "padding:8px 12px;border-radius:6px;background:rgba(8,12,18,0.78);color:#d7e3f0;" +
    "font:12px/1.55 ui-monospace,Menlo,Consolas,monospace;pointer-events:none;white-space:nowrap;";
  const rows = [0, 1, 2].map(() => {
    const row = document.createElement("div");
    row.className = "profiler-row";
    element.appendChild(row);
    return row;
  });
  const update = (data: ProfilerPanelData): void => {
    rows[0]!.textContent = `fps ${data.fps.toFixed(1)} · 帧 ${data.frameMs.toFixed(2)}ms · p95 ${data.p95Ms.toFixed(2)}ms · 采样帧数 ${data.frames}`;
    rows[1]!.textContent = `区块数 ${data.chunks} · 实体数 ${data.entities} · 网格队列 ${data.meshQueue}`;
    rows[2]!.textContent = `内存 ${data.memoryMB.toFixed(1)} MB`;
  };
  update({
    fps: 0,
    frameMs: 0,
    p95Ms: 0,
    frames: 0,
    chunks: 0,
    entities: 0,
    meshQueue: 0,
    memoryMB: 0,
  });
  return { element, update };
}

