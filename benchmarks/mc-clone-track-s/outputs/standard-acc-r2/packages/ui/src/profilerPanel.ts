export interface ProfilerPanelData {
  fps: number;
  frameMs: number;
  p95Ms: number;
  sampleFrames: number;
  chunks: number;
  entities: number;
  meshQueue: number;
  lastMeshMs?: number;
  memoryMB: number;
}

export interface ProfilerPanel {
  element: HTMLElement;
  update(data: ProfilerPanelData): void;
}

export function createProfilerPanel(): ProfilerPanel {
  const element = document.createElement('div');
  element.id = 'profiler-panel';
  const rows = [0, 1, 2].map((index) => {
    const row = document.createElement('div');
    row.className = 'profiler-row';
    row.dataset.row = String(index + 1);
    element.appendChild(row);
    return row;
  });

  const update = (data: ProfilerPanelData): void => {
    rows[0]!.textContent = `fps ${data.fps.toFixed(1)} · 帧 ${data.frameMs.toFixed(2)}ms · p95 ${data.p95Ms.toFixed(2)}ms`;
    rows[1]!.textContent = `采样帧数 ${data.sampleFrames} · 区块数 ${data.chunks} · 实体数 ${data.entities}`;
    rows[2]!.textContent = `网格队列 ${data.meshQueue} · 网格耗时 ${(data.lastMeshMs ?? 0).toFixed(2)}ms · 内存 MB ${data.memoryMB.toFixed(1)}`;
  };

  update({
    fps: 0,
    frameMs: 0,
    p95Ms: 0,
    sampleFrames: 0,
    chunks: 0,
    entities: 0,
    meshQueue: 0,
    lastMeshMs: 0,
    memoryMB: 0,
  });

  return { element, update };
}
