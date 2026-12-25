export class TagCycleError extends Error {
  readonly chain: string[];

  constructor(chain: string[]) {
    super(`标签循环引用: ${chain.join(" -> ")}`);
    this.name = "TagCycleError";
    this.chain = chain;
  }
}

function normalizeTag(tag: string): string {
  return tag.startsWith("#") ? tag.slice(1) : tag;
}

export class TagStore {
  private readonly tags = new Map<string, Set<string>>();

  add(tag: string, member: string): void {
    const key = normalizeTag(tag);
    let set = this.tags.get(key);
    if (!set) {
      set = new Set<string>();
      this.tags.set(key, set);
    }
    set.add(member);
  }

  define(tag: string, members: readonly string[]): void {
    for (const member of members) this.add(tag, member);
  }

  has(tag: string): boolean {
    return this.tags.has(normalizeTag(tag));
  }

  expand(tag: string): Set<string> {
    const result = new Set<string>();
    const visiting: string[] = [];
    const visited = new Set<string>();
    const visit = (rawTag: string): void => {
      const key = normalizeTag(rawTag);
      const cycleIndex = visiting.indexOf(key);
      if (cycleIndex >= 0) {
        throw new TagCycleError([...visiting.slice(cycleIndex), key]);
      }
      if (visited.has(key)) return;
      const members = this.tags.get(key);
      if (!members) return;
      visiting.push(key);
      for (const member of [...members].sort()) {
        if (member.startsWith("#")) visit(member);
        else result.add(member);
      }
      visiting.pop();
      visited.add(key);
    };
    visit(tag);
    return result;
  }
}

export const tags = new TagStore();

export function addTag(tag: string, member: string): void {
  tags.add(tag, member);
}

export function expandTag(tag: string): Set<string> {
  return tags.expand(tag);
}

