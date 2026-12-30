import {SavedQuery} from "../../shared/protocol/saved_query";
import {InitialQuery} from "../InitialQuery";
import {describeStart, QueryViewModel} from "../viewmodels/query_viewmodel";
import {SavePlan} from "../viewmodels/saved_queries_viewmodel";

type Owner = Omit<ConstructorParameters<typeof QueryViewModel>[0], "openNewQuery"> & {
  readonly currentQuery: InitialQuery;
  openNewQuery(query: InitialQuery, name: string): object | null;
  namedQueryUrl(query: InitialQuery, name: string): string;
};

function initial(row: SavedQuery) {
  return InitialQuery.ofGeneralQuery(row.query, row.start);
}

export class SavedDialog {
  editor?: QueryViewModel;
  source?: SavedQuery;
  reviewing = false;
  deleting?: SavedQuery;
  replacement?: SavePlan;
  blocked: SavedQuery[] = [];
  error = "";
  private epoch: number;
  private editToken = 0;

  constructor(private owner: Owner) {
    this.epoch = this.saved.accountEpoch;
  }

  get saved() { return this.owner.savedQueriesViewModel; }
  get canOpenAll() { return this.saved.rows.length > 0; }

  cancel() {
    this.reviewing = false;
    this.saved.syntaxEditor = this.editor = this.source = this.deleting = this.replacement = undefined;
    this.error = "";
  }

  reset() {
    this.cancel();
    this.blocked = [];
    this.epoch = this.saved.accountEpoch;
  }

  review(row: SavedQuery) {
    this.edit(row, true);
  }

  edit(row: SavedQuery, reviewing = false) {
    this.reviewing = reviewing;
    this.source = reviewing ? undefined : row;
    // The fields throttle syntax checks. A queued callback can outlive the dialog.
    const epoch = this.epoch;
    const token = ++this.editToken;
    const editor = new QueryViewModel({
      savedQueriesViewModel: this.saved,
      tabName: row.name,
      performSyntaxCheck: query => {
        if (epoch === this.saved.accountEpoch && this.editor && this.editToken === token) this.owner.performSyntaxCheck(query);
      },
      renameTab: () => { throw Error("Cannot rename a running tab from saved queries"); },
      openNewQuery: () => { throw Error("Cannot launch from a saved query draft"); },
      openCurrentQuery: () => { throw Error("Cannot launch from a saved query draft"); }
    });
    this.editor = editor;
    this.editor.resetToSaved(row);
    this.saved.syntaxEditor = this.editor;
    this.editor.onQueryChanged(this.editor.query);
  }

  private finish(success: boolean) {
    if (success) this.cancel();
    else {
      this.replacement = undefined;
      this.error = "Could not apply this change. Cancel and review the latest saved queries.";
    }
  }

  save() {
    const draft = this.editor?.toDraft();
    if (!draft || this.epoch !== this.saved.accountEpoch ||
        (!this.reviewing && (!this.source || !this.saved.matches(this.source)))) {
      return this.finish(false);
    }
    const plan = this.saved.prepareSave(draft, this.source?.id);
    if (plan.kind === "confirm") this.replacement = plan;
    else {
      const success = this.saved.commitSave(plan, this.epoch);
      if (success && this.reviewing && plan.kind === "unchanged") this.saved.dismissAlert();
      this.finish(success);
    }
  }

  replace() {
    if (this.replacement) this.finish(this.saved.commitSave(this.replacement, this.epoch, true));
  }

  remove(row: SavedQuery) { this.deleting = row; }

  confirmDelete() {
    if (this.deleting) this.finish(this.saved.deleteSaved(this.deleting, this.epoch));
  }

  url(row: SavedQuery) { return this.owner.namedQueryUrl(initial(row), row.name); }

  private open(row: SavedQuery) {
    try { return !!this.owner.openNewQuery(initial(row), row.name); }
    catch { return false; }
  }

  launch(row: SavedQuery, current: boolean) {
    if (this.epoch !== this.saved.accountEpoch) return;
    if (!current) {
      this.blocked = this.open(row) ? [] : [row];
      return;
    }
    const running = this.owner.currentQuery;
    const target = initial(row);
    // Fragment-only navigation would leave the running tab's title unchanged.
    if (running.toQueryString() === target.toQueryString() &&
        JSON.stringify(running.searchOrigin.toJson()) === JSON.stringify(target.searchOrigin.toJson())) {
      this.owner.renameTab(row.name);
    } else {
      this.owner.openCurrentQuery(target, row.name);
    }
  }

  openAll(): SavedQuery[] {
    if (this.epoch !== this.saved.accountEpoch) return [];
    return this.blocked = this.saved.rows.filter(row => !this.open(row));
  }

  start(row: SavedQuery) {
    return describeStart(row.start);
  }
}

export const savedQueriesDialogComponent = {
  props: {state: Object},
  data() { return {dialog: new SavedDialog(this.state)}; },
  mounted() {
    this.$refs.modal.addEventListener("show.bs.modal", (event: any) => {
      const saved = this.dialog.saved;
      if (event.relatedTarget?.hasAttribute("data-review-save") && saved.canReview) {
        this.dialog.review(saved.rejectedDraft);
      }
    });
    this.$refs.modal.addEventListener("shown.bs.modal", () => this.$refs.fields?.focus());
    this.$refs.modal.addEventListener("hidden.bs.modal", () => this.dialog.reset());
  },
  watch: {
    "state.savedQueriesViewModel.accountEpoch"() { this.dialog.reset(); }
  },
  methods: {
    edit(row: SavedQuery) {
      this.dialog.edit(row);
      this.$nextTick(() => this.$refs.fields?.focus());
    }
  },
  template: `
    <div id="savedQueriesDialog" ref="modal" class="modal fade" tabindex="-1" aria-labelledby="savedTitle">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h5 id="savedTitle" class="modal-title">{{ dialog.reviewing ? 'Review Saved Query' : 'Saved queries' }}</h5>
            <button class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body text-break">
            <div v-if="dialog.saved.status && !dialog.reviewing" role="status">
              {{ dialog.saved.status }}
              <button v-if="!dialog.editor && !dialog.deleting && dialog.saved.canReview"
                      class="btn btn-sm btn-outline-dark" @click="dialog.review(dialog.saved.rejectedDraft)">Review and Save</button>
            </div>
            <p v-if="dialog.error" role="alert" class="text-danger">{{ dialog.error }}</p>
            <template v-if="dialog.editor">
              <p v-if="dialog.reviewing && !dialog.replacement" class="alert alert-warning">
                Your saved queries changed. Review your draft before saving it to the latest list.
              </p>
              <fieldset v-show="!dialog.reviewing || !dialog.replacement" :disabled="!!dialog.replacement">
                <query-fields-component ref="fields" :self="dialog.editor" prefix="saved" />
              </fieldset>
              <div v-if="dialog.replacement" role="alert" class="alert alert-warning mt-2">
                <strong v-if="dialog.reviewing">Replace “{{ dialog.replacement.destination.name }}”?</strong>
                <span v-else>Replacing “{{ dialog.replacement.destination.name }}” also removes “{{ dialog.source.name }}”.</span>
                <div class="mt-2"><b>Currently saved</b><br>{{ dialog.replacement.destination.query || '(all messages)' }}
                  · {{ dialog.start(dialog.replacement.destination) }}</div>
                <div class="mt-2"><b>Your proposed replacement</b><br>{{ dialog.replacement.proposed.query || '(all messages)' }}
                  · {{ dialog.start(dialog.replacement.proposed) }}</div>
              </div>
            </template>
            <div v-else-if="dialog.deleting">
              Delete “{{ dialog.deleting.name }}”?
              <div>{{ dialog.deleting.query || '(all messages)' }} · {{ dialog.start(dialog.deleting) }}</div>
            </div>
            <template v-else>
              <div v-if="dialog.blocked.length" role="alert" class="alert alert-warning">
                These tabs were blocked. Open each link to retry.
                <a v-for="row in dialog.blocked" :key="row.id" class="d-block" target="_blank"
                   rel="noopener" :href="dialog.url(row)">{{ row.name }}</a>
              </div>
              <p v-if="!dialog.saved.rows.length">No saved queries.</p>
              <div v-for="row in dialog.saved.rows" :key="row.id" class="border-bottom py-2">
                <strong>{{ row.name }}</strong>
                <div>{{ row.query || '(all messages)' }}</div>
                <small>Start at {{ dialog.start(row) }}</small>
                <div class="d-flex flex-wrap gap-2 mt-2">
                  <button class="btn btn-sm btn-outline-dark" :disabled="!dialog.saved.canEdit" @click="edit(row)">Edit</button>
                  <button class="btn btn-sm btn-outline-danger" :disabled="!dialog.saved.canEdit"
                          @click="dialog.remove(row)">Delete</button>
                  <button class="btn btn-sm btn-outline-success" data-bs-dismiss="modal" @click="dialog.launch(row,true)">This Tab</button>
                  <button class="btn btn-sm btn-success" @click="dialog.launch(row,false)">Query</button>
                </div>
              </div>
            </template>
          </div>
          <div v-if="dialog.replacement" class="modal-footer">
            <button class="btn btn-outline-secondary" @click="dialog.replacement = undefined">Cancel</button>
            <button class="btn btn-warning" :disabled="!dialog.saved.canEdit" @click="dialog.replace()">Replace</button>
          </div>
          <div v-else-if="dialog.editor || dialog.deleting" class="modal-footer">
            <button class="btn btn-outline-secondary" @click="dialog.cancel()">Cancel</button>
            <button v-if="dialog.editor" class="btn btn-success" @click="dialog.save()"
                    :disabled="!dialog.saved.canEdit || !dialog.editor.toDraft()">Save</button>
            <button v-else class="btn btn-danger" :disabled="!dialog.saved.canEdit" @click="dialog.confirmDelete()">Delete</button>
          </div>
          <div v-else class="modal-footer">
            <button class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button>
            <button class="btn btn-success" :disabled="!dialog.canOpenAll" @click="dialog.openAll()">Open All</button>
          </div>
        </div>
      </div>
    </div>
  `
};
