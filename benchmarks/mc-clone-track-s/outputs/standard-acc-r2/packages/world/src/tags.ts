export class TagCycleError extends Error {
  constructor(readonly chain: string[]) {
    super(`标签循环引用: ${chain.join(' -> ')}`);
    this.name = 'TagCycleError';
  }
}

export class TagRegistry {
  private readonly tags = new Map<string, Set<string>>();

  private normalize(tag: string): string {
    return tag.startsWith('#') ? tag : `#${tag}`;
  }

  define(tag: string, members: Iterable<string>): this {
    this.tags.set(this.normalize(tag), new Set(members));
    return this;
  }

  add(tag: string, member: string): this {
    const key = this.normalize(tag);
    let members = this.tags.get(key);
    if (!members) {
      members = new Set<string>();
      this.tags.set(key, members);
    }
    members.add(member);
    return this;
  }

  has(tag: string): boolean {
    return this.tags.has(this.normalize(tag));
  }

  expand(tag: string): Set<string> {
    const key = this.normalize(tag);
    const result = new Set<string>();
    if (!this.tags.has(key)) return result;
    const stack: string[] = [];
    const visiting = new Set<string>();
    const visit = (current: string): void => {
      if (visiting.has(current)) {
        const start = stack.indexOf(current);
        throw new TagCycleError([...stack.slice(start), current]);
      }
      const members = this.tags.get(current);
      if (!members) return;
      visiting.add(current);
      stack.push(current);
      for (const member of members) {
        if (member.startsWith('#')) visit(this.normalize(member));
        else result.add(member);
      }
      stack.pop();
      visiting.delete(current);
    };
    visit(key);
    return result;
  }
}
