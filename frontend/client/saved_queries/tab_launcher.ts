import {SavedQuery} from "../../shared/protocol/saved_query";

const key = "z2k.openSavedTabs";

export type LaunchMode = "all" | "next" | "retry";

type Destination = {readonly sessionStorage: Pick<Storage, "setItem">};

// Consume the handoff once, before this tab can open any more tabs.
// Resolve IDs against the authenticated user's list, never against supplied URLs.
export class TabLauncher {
  private account?: string;
  private ids: string[] = [];
  error = "";

  constructor(storage?: Pick<Storage, "getItem" | "removeItem">) {
    try {
      storage ??= window.sessionStorage;
      const raw = storage.getItem(key);
      if (!raw) return;
      storage.removeItem(key);
      const {account, ids} = JSON.parse(raw);
      if (typeof account === "string" && Array.isArray(ids) && ids.every(id => typeof id === "string")) {
        this.account = account;
        this.ids = [...new Set<string>(ids)];
      }
    } catch { /* Storage can be unavailable. An ordinary tab still works. */ }
  }

  remaining(account: string | undefined, rows: SavedQuery[]) {
    if (!account || account !== this.account || !this.ids.length) return [];
    const byId = new Map(rows.map(row => [row.id, row]));
    return this.ids.flatMap(id => byId.get(id) ?? []);
  }

  dismiss() {
    this.account = undefined;
    this.ids = [];
    this.error = "";
  }

  launch(account: string, saved: SavedQuery[], mode: LaunchMode,
      open: (row: SavedQuery) => Destination | null) {
    const rows = mode === "all" ? saved : this.remaining(account, saved);
    const pending: string[] = [];
    let last: Destination | undefined;
    // Keep window.open synchronous with the click. Only the last successful
    // tab should get a prompt, even if several pop-ups were allowed.
    for (const [index, row] of rows.entries()) {
      if (mode !== "next" || index === 0) {
        try {
          const tab = open(row);
          if (tab) {
            last = tab;
            continue;
          }
        } catch { /* Treat a failed launch like a blocked pop-up. */ }
      }
      pending.push(row.id);
    }
    this.dismiss();
    if (!pending.length) return;
    if (last) {
      try {
        last.sessionStorage.setItem(key, JSON.stringify({account, ids: pending}));
        return;
      } catch {
        this.error = "Continue here because the new tab could not receive the list.";
      }
    } else {
      this.error = "Could not open a tab. Check your pop-up settings.";
    }
    this.account = account;
    this.ids = pending;
  }
}
