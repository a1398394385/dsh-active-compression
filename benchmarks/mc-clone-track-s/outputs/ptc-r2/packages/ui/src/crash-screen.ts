// 崩溃屏：把错误报告渲染为可读的全屏提示，提供重新加载恢复入口。

import { renderText, type ErrorReport } from '@mc/core';

export function mountCrashScreen(report: ErrorReport): HTMLElement {
  let root = document.getElementById('crash-screen');
  if (!root) {
    root = document.createElement('div');
    root.id = 'crash-screen';
    root.style.position = 'fixed';
    root.style.inset = '0';
    root.style.zIndex = '30';
    root.style.background = '#181013';
    root.style.color = '#ffd9d9';
    root.style.padding = '24px';
    root.style.overflow = 'auto';
    root.style.fontFamily = 'ui-monospace, Menlo, Consolas, monospace';
    root.style.whiteSpace = 'pre-wrap';
    document.body.appendChild(root);
  }
  root.textContent = '';
  const title = document.createElement('div');
  title.style.fontSize = '20px';
  title.style.marginBottom = '12px';
  title.textContent = '游戏崩溃 — 已捕获错误';
  const body = document.createElement('pre');
  body.style.margin = '0 0 16px 0';
  body.textContent = renderText(report);
  const button = document.createElement('button');
  button.id = 'crash-reload';
  button.textContent = '重新加载';
  button.style.padding = '8px 16px';
  button.style.cursor = 'pointer';
  button.addEventListener('click', () => { window.location.reload(); });
  root.append(title, body, button);
  return root;
}
