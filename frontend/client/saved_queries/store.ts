import {drequests} from "../../shared/protocol/message/drequest";
import {decodeCollection, decodeItem, encodeItem, SavedQuery} from "../../shared/protocol/saved_query";

type Proposal = drequests.SavedQueriesSync;

// Decoding sorts bookmarks by name, so compare lists independently of insertion order.
function sameItems(a: SavedQuery[], b: SavedQuery[]) {
  const byId = new Map(a.map(row => [row.id, JSON.stringify(encodeItem(row))]));
  return a.length === b.length && b.every(row => byId.get(row.id) === JSON.stringify(encodeItem(row)));
}

// Store the same proposal we send. A pending edit survives This Tab navigation
// until the server responds, then becomes an ordinary timestamped list.
export class SavedQueryStore {
  private readonly key: string;
  private readonly reviewKey: string;

  static browser(userId: string) {
    return new SavedQueryStore(window.localStorage, userId, window.sessionStorage);
  }

  constructor(private readonly storage: Storage, userId: string, private readonly session?: Storage) {
    if (!userId) throw Error("Missing saved query account");
    this.key = "z2k.saved.v2." + encodeURIComponent(userId);
    this.reviewKey = this.key + ".review";
  }

  load(): Proposal {
    const raw = this.storage.getItem(this.key);
    if (raw !== null) return drequests.SavedQueriesSync.tryParseJson(JSON.parse(raw));
    return this.previousList() ?? new drequests.SavedQueriesSync(0, false, []);
  }

  save(edit: Proposal) {
    this.storage.setItem(this.key, JSON.stringify(edit.toJson()));
  }

  // Only the originating tab needs the draft. Keep it across This Tab navigation
  // without adding fields to the shared list or sending them to the server.
  rememberReview(draft: SavedQuery | undefined, rejected: boolean) {
    if (!draft && !rejected) this.session?.removeItem(this.reviewKey);
    else this.session?.setItem(this.reviewKey, JSON.stringify([rejected, draft ? encodeItem(draft) : null]));
  }

  loadReview() {
    const raw = this.session?.getItem(this.reviewKey);
    if (!raw) return undefined;
    const [rejected, item] = JSON.parse(raw);
    return {rejected: rejected === true, draft: item === null ? undefined : decodeItem(item)};
  }

  confirm(list: Proposal, pending?: Proposal) {
    // A peer's broadcast can arrive before our edit reply. Never erase an
    // outstanding save from this tab or another tab using the same account.
    const raw = this.storage.getItem(this.key);
    if (raw !== null) {
      const current = drequests.SavedQueriesSync.tryParseJson(JSON.parse(raw));
      if (current.isEdit && (!pending || current.version !== pending.version ||
          !sameItems(current.items, pending.items))) return;
      if (current.version > list.version) return;
    }
    this.save(list);
  }

  // Import a single confirmed pre-release copy. It predates timestamped
  // versions, so any real server timestamp takes precedence. Leave v1 intact.
  private previousList(): Proposal | undefined {
    const prefix = this.key.replace("v2.", "v1.") + ":confirmed:";
    let items: unknown[] | undefined;
    for (let i = 0; i < this.storage.length; ++i) {
      const key = this.storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      if (items) throw Error("Multiple legacy saved query lists");
      const value = JSON.parse(this.storage.getItem(key)!);
      if (!Array.isArray(value?.[2])) throw Error("Invalid legacy saved query list");
      items = value[2];
    }
    if (!items) return;
    for (const item of items) {
      if (!Array.isArray(item) || !Array.isArray(item[3])) continue;
      const start = item[3];
      if (start.length === 1 && start[0] === "Begin") item[3] = [["zg", [0]]];
      if (start.length === 1 && start[0] === "End") item[3] = [["end", []]];
      if (start.length === 2 && start[0] === "ZgramId") item[3] = [["zg", [start[1]]]];
      if (start.length === 2 && start[0] === "Timestamp") item[3] = [["ts", start[1]]];
    }
    return new drequests.SavedQueriesSync(1, false, decodeCollection(items));
  }
}
