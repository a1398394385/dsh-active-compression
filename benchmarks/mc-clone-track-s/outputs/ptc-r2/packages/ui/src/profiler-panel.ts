// 调试性能面板：固定 3 行展示 fps、帧时、p95、采样帧数、区块/实体数、网格队列与内存。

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

export function formatProfilerLines(data: ProfilerPanelData): string[] {
  return [
    `fps ${data.fps.toFixed(1)} | 帧 ${data.frameMs.toFixed(2)}ms | p95 ${data.p95Ms.toFixed(2)}ms`,
    `采样帧数 ${data.frames} | 区块数 ${data.chunks} | 实体数 ${data.entities}`,
    `网格队列 ${data.meshQueue} | 内存 ${data.memoryMB.toFixed(1)} MB`,
  ];
}

export function mountProfilerPanel(el: HTMLElement, getData: () => ProfilerPanelData, intervalMs = 250): () => void {
  const render = (): void => {
    el.textContent = formatProfilerLines(getData()).join('\n');
  };
  el.style.display = 'block';
  render();
  const timer = window.setInterval(render, intervalMs);
  return () => {
    window.clearInterval(timer);
  };
}
