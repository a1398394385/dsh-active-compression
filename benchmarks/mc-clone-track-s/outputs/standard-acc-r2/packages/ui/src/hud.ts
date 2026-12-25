export class Hud {
  readonly root: HTMLElement;
  width = 0;
  height = 0;

  constructor(parent: HTMLElement = document.body) {
    const existing = document.getElementById('hud');
    if (existing) {
      this.root = existing;
    } else {
      const created = document.createElement('div');
      created.id = 'hud';
      parent.appendChild(created);
      this.root = created;
    }
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.root.dataset.width = String(width);
    this.root.dataset.height = String(height);
  }
}
