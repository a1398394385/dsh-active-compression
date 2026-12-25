// 标签系统：方块与物品共用的嵌套标签集合，支持环引用检测与未知标签降级。

export class TagCycleError extends Error {
  constructor(tag: string) {
    super(`标签循环引用: #${tag}`);
    this.name = 'TagCycleError';
  }
}

function normalizeTag(tag: string): string {
  return tag.startsWith('#') ? tag.slice(1) : tag;
}

export class TagRegistry {
  private readonly tags = new Map<string, string[]>();

  define(tag: string, entries: readonly string[]): void {
    this.tags.set(normalizeTag(tag), [...entries]);
  }

  has(tag: string): boolean {
    return this.tags.has(normalizeTag(tag));
  }

  names(): string[] {
    return [...this.tags.keys()].sort();
  }

  expand(tag: string): Set<string> {
    const result = new Set<string>();
    const visiting = new Set<string>();
    const visit = (key: string): void => {
      if (visiting.has(key)) throw new TagCycleError(key);
      const entries = this.tags.get(key);
      if (!entries) return;
      visiting.add(key);
      for (const entry of entries) {
        if (entry.startsWith('#')) visit(normalizeTag(entry));
        else result.add(entry);
      }
      visiting.delete(key);
    };
    visit(normalizeTag(tag));
    return result;
  }
}

export const tags = new TagRegistry();
