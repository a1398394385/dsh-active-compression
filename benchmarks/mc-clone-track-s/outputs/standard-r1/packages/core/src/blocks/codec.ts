import type { PropertyDef, PropertyValue } from "./registry";

export interface StateDescriptor {
  block: string;
  properties: Record<string, PropertyValue>;
}

const KEY_SEPARATOR = "\u0001";

function canonicalKey(desc: StateDescriptor): string {
  const keys = Object.keys(desc.properties).sort();
  const parts = keys.map((k) => `${k}=${String(desc.properties[k])}`);
  return [desc.block, ...parts].join(KEY_SEPARATOR);
}

function enumerateCombinations(
  properties: Record<string, PropertyDef>,
): Array<Record<string, PropertyValue>> {
  const keys = Object.keys(properties).sort();
  let combos: Array<Record<string, PropertyValue>> = [{}];
  for (const key of keys) {
    const def = properties[key]!;
    const next: Array<Record<string, PropertyValue>> = [];
    for (const combo of combos) {
      for (const value of def.values) next.push({ ...combo, [key]: value });
    }
    combos = next;
  }
  return combos;
}

export class StateCodec {
  private readonly definitions = new Map<string, Record<string, PropertyDef>>();
  private readonly keyToId = new Map<string, number>();
  private readonly idToDescriptor: StateDescriptor[] = [];

  get stateCount(): number {
    return this.idToDescriptor.length;
  }

  registerBlock(name: string, properties: Record<string, PropertyDef> = {}): number {
    if (this.definitions.has(name)) throw new Error(`重复注册方块: ${name}`);
    this.definitions.set(name, properties);
    const start = this.idToDescriptor.length;
    for (const combo of enumerateCombinations(properties)) {
      const descriptor: StateDescriptor = { block: name, properties: combo };
      const id = this.idToDescriptor.length;
      this.idToDescriptor.push(descriptor);
      this.keyToId.set(canonicalKey(descriptor), id);
    }
    return start;
  }

  private normalize(desc: StateDescriptor): StateDescriptor {
    const properties = this.definitions.get(desc.block);
    if (!properties) throw new Error(`未知方块: ${desc.block}`);
    const full: Record<string, PropertyValue> = {};
    for (const key of Object.keys(properties)) full[key] = properties[key]!.default;
    for (const key of Object.keys(desc.properties)) {
      const def = properties[key];
      if (!def) throw new Error(`方块 ${desc.block} 不存在属性 ${key}`);
      const value = desc.properties[key]!;
      if (!def.values.includes(value)) {
        throw new Error(`方块 ${desc.block} 属性 ${key} 非法值: ${String(value)}`);
      }
      full[key] = value;
    }
    return { block: desc.block, properties: full };
  }

  encode(desc: StateDescriptor): number {
    const id = this.keyToId.get(canonicalKey(this.normalize(desc)));
    if (id === undefined) throw new Error(`未知状态: ${canonicalKey(desc)}`);
    return id;
  }

  decode(id: number): StateDescriptor {
    if (!Number.isInteger(id) || id < 0 || id >= this.idToDescriptor.length) {
      throw new RangeError(`非法状态 id: ${id}`);
    }
    const desc = this.idToDescriptor[id]!;
    return { block: desc.block, properties: { ...desc.properties } };
  }
}

