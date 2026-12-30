import {SearchOrigin} from "./zephyrgram";

export interface SavedQuery {
  id: string;
  name: string;
  query: string;
  start: SearchOrigin;
}

export type Draft = Omit<SavedQuery, "id">;
export type EncodedItem = [string, string, string, ReturnType<SearchOrigin["toJson"]>];

export function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Saved query name is blank");
  return trimmed;
}

function validateItem(item: SavedQuery): SavedQuery {
  const {id, name, query, start} = item;
  if (typeof name !== "string" || typeof query !== "string") throw new Error("Invalid saved query text");
  const value = start.acceptVisitor<number>({
    visitEnd: () => 0,
    visitTimestamp: seconds => seconds,
    visitZgramId: id => id.raw
  });
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid saved query starting position");
  return {id: decodeUuid(id), name: normalizeName(name), query, start};
}

export function decodeItem(value: unknown): SavedQuery {
  if (!Array.isArray(value) || value.length !== 4) throw new Error("Invalid saved query record");
  const [id, name, query, start] = value;
  return validateItem({id, name, query, start: SearchOrigin.tryParseJson(start)});
}

export function encodeItem(item: SavedQuery): EncodedItem {
  const {id, name, query, start} = validateItem(item);
  return [id, name, query, start.toJson()];
}

export function replace(existing: SavedQuery, draft: Draft): SavedQuery {
  return validateItem({...draft, id: existing.id});
}

export function createItem(draft: Draft, uuid: () => string = () => crypto.randomUUID()): SavedQuery {
  return validateItem({...draft, id: uuid()});
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function decodeCollection(value: unknown): SavedQuery[] {
  if (!Array.isArray(value)) throw new Error("Invalid saved query collection");
  const ids = new Set<string>();
  const names = new Set<string>();
  const items: SavedQuery[] = [];
  for (const record of value) {
    const item = decodeItem(record);
    if (ids.has(item.id) || names.has(item.name)) throw new Error("Duplicate saved query ID or name");
    ids.add(item.id);
    names.add(item.name);
    items.push(item);
  }
  return items.sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id));
}

export function decodeUuid(id: unknown): string {
  if (typeof id !== "string" || id.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("Invalid saved query UUID");
  }
  return id.toLowerCase();
}

export function decodeVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid saved query version");
  }
  return value;
}
