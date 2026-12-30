import {drequests} from "../../shared/protocol/message/drequest";
import {dresponses} from "../../shared/protocol/message/dresponse";
import {createItem, Draft, encodeItem, replace, SavedQuery} from "../../shared/protocol/saved_query";
import {SavedQueryStore} from "../saved_queries/store";

export interface SavePlan {
  kind: "unchanged" | "ready" | "confirm";
  source?: SavedQuery;
  destination?: SavedQuery;
  proposed: SavedQuery;
}

export function sameSavedQuery(a?: SavedQuery, b?: SavedQuery) {
  return JSON.stringify(a && encodeItem(a)) === JSON.stringify(b && encodeItem(b));
}

export class SavedQueriesViewModel {
  accountEpoch = 0;
  rows: SavedQuery[] = [];
  syntaxEditor?: {query: string; onAckSyntaxCheck(ack: dresponses.AckSyntaxCheck): void};
  private account?: string;
  private store?: SavedQueryStore;
  private subscription = false;
  private syncing = false;
  private version = 0;
  private pending?: drequests.SavedQueriesSync;
  private error = "";
  private notice = "";
  private pendingDraft?: SavedQuery;
  rejectedDraft?: SavedQuery;
  private errorDismissed = false;

  get alert() {
    return this.error && !this.errorDismissed ? this.error : this.notice;
  }

  get canReview() {
    return !!this.rejectedDraft && this.canEdit;
  }

  dismissAlert() {
    if (this.error && !this.errorDismissed) {
      this.errorDismissed = true;
      return;
    }
    this.clearReview();
  }

  private clearReview() {
    this.notice = "";
    this.rejectedDraft = undefined;
    try { this.store?.rememberReview(undefined, false); } catch { this.fail(); }
  }

  private rejected(draft?: SavedQuery) {
    this.rejectedDraft = draft;
    this.notice = draft ? "“" + draft.name + "” was not saved. Your change was not applied because the list changed elsewhere." :
        "Your change was not applied. Check the latest saved queries before retrying an edit or deletion.";
  }

  constructor(public send: (request: drequests.SavedQueriesSync) => void = () => { throw Error("Offline"); },
      private open = SavedQueryStore.browser) {}

  get status() {
    if (this.error) return this.error;
    if (!this.store) return "Saved queries offline.";
    if (this.pending) return "Saved query changes pending.";
    return this.canEdit ? this.notice : "Syncing saved queries…";
  }

  get canEdit() {
    return !!this.store && this.subscription && !this.syncing && !this.pending && !this.error;
  }

  attach(userId: string) {
    if (this.account !== userId) this.signOut();
    if (!userId || this.store) return;
    this.account = userId;
    this.errorDismissed = false;
    this.error = "";
    try {
      this.store = this.open(userId);
      const list = this.store.load();
      this.version = list.version;
      this.rows = list.items;
      this.pending = list.isEdit ? list : undefined;
      const review = this.store.loadReview();
      if (review?.rejected) this.rejected(review.draft);
      else if (this.pending && review?.draft && this.pending.items.some(row => sameSavedQuery(row, review.draft))) {
        this.pendingDraft = review.draft;
      }
      this.syncing = true;
      // Allow the transport to replay queued packets before resyncing.
      if (this.subscription) {
        const epoch = this.accountEpoch;
        queueMicrotask(() => {
          if (epoch === this.accountEpoch && this.store && this.syncing) this.propose();
        });
      }
    } catch { this.fail(); }
  }

  subscribed() {
    if (this.subscription || !this.store || this.error) return;
    this.subscription = true;
    this.propose();
  }

  private propose() {
    try { this.send(this.pending ?? new drequests.SavedQueriesSync(this.version, false, this.rows)); }
    catch { this.error = "Saved query sync interrupted. Reconnect to retry."; }
  }

  disconnect() {
    this.store = this.pending = this.pendingDraft = undefined;
    this.syncing = false;
  }

  signOut() {
    this.clearReview();
    this.disconnect();
    ++this.accountEpoch;
    this.subscription = false;
    this.account = this.syntaxEditor = undefined;
    this.rows = [];
    this.version = 0;
    this.error = this.notice = "";
  }

  private fail() {
    this.errorDismissed = false;
    this.error = "Saved query storage unavailable. Changes may not be saved.";
  }

  prepareSave(draft: Draft, editingId?: string): SavePlan {
    const source = this.rows.find(row => row.id === editingId);
    if (editingId && !source) throw Error("Saved query was deleted.");
    const destination = this.rows.find(row => row.name === draft.name.trim());
    const existing = destination ?? source;
    const proposed = existing ? replace(existing, draft) : createItem(draft);
    const collision = destination && source && destination.id !== source.id;
    const kind = collision ? "confirm" : sameSavedQuery(existing, proposed) ? "unchanged" :
        destination && !source ? "confirm" : "ready";
    return {kind, source, destination, proposed};
  }

  commitSave(plan: SavePlan, epoch: number, confirmed = false): boolean {
    const {kind, source, destination, proposed} = plan;
    if (epoch !== this.accountEpoch || (kind === "confirm" && !confirmed) ||
        !sameSavedQuery(source, this.rows.find(row => row.id === source?.id)) ||
        !sameSavedQuery(destination, this.rows.find(row => row.name === proposed.name))) return false;
    if (kind === "unchanged") return this.canEdit;
    const remaining = this.rows.filter(row => row.id !== source?.id && row.id !== destination?.id);
    return this.commit([...remaining, proposed], epoch, proposed);
  }

  matches(row: SavedQuery) {
    return sameSavedQuery(row, this.rows.find(current => current.id === row.id));
  }

  deleteSaved(row: SavedQuery, epoch: number) {
    return epoch === this.accountEpoch && this.matches(row) &&
        this.commit(this.rows.filter(current => current.id !== row.id), epoch);
  }

  commit(items: SavedQuery[], accountEpoch: number, draft?: SavedQuery) {
    if (this.accountEpoch !== accountEpoch || !this.canEdit) return false;
    const edit = new drequests.SavedQueriesSync(this.version, true, items);
    try {
      this.store!.rememberReview(draft, false);
      this.store!.save(edit);
    } catch {
      this.fail();
      return false;
    }
    this.notice = "";
    this.rejectedDraft = undefined;
    this.pendingDraft = draft;
    this.pending = edit;
    this.propose();
    return true;
  }

  receive(update: dresponses.SavedQueriesUpdate, epoch = this.accountEpoch) {
    if (epoch !== this.accountEpoch || !this.subscription || !this.store || this.error) return;
    const {version, items, status} = update;
    const pending = status === dresponses.SavedQueriesStatus.Update ? undefined : this.pending;
    if (pending) {
      this.pending = undefined;
      if (status === dresponses.SavedQueriesStatus.Rejected) {
        this.rejected(this.pendingDraft);
        try { this.store.rememberReview(this.pendingDraft, true); } catch { this.fail(); }
      } else {
        this.clearReview();
      }
      this.pendingDraft = undefined;
    }
    this.syncing = false;
    this.version = version;
    this.rows = items;
    try {
      this.store.confirm(new drequests.SavedQueriesSync(version, false, items), pending);
    } catch { this.fail(); }
  }
}
