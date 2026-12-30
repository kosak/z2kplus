// Copyright 2023 The Z2K Plus+ Authors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import {describeStart, QueryViewModel} from "../viewmodels/query_viewmodel";

export const queryDialogComponent = {
    props: {
        self: QueryViewModel
    },
    mounted() {
        this.$refs.modal.addEventListener('show.bs.modal', () => this.self.onShow());
        this.$refs.modal.addEventListener('shown.bs.modal', () => this.$refs.fields.focus());
    },
    methods: {
        describeStart,
        run(target: "current" | "new" | "replace") {
            const done = target === "replace" ? this.self.replaceAndRun() : this.self.performQuery(target);
            if (done) this.$refs.close.click();
        }
    },
    template: `
      <div ref="modal" id="queryDialog" class="modal modal-lg fade" tabindex="-1">
      <div class="modal-dialog">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Query</h5>
            <button ref="close" tabIndex="-1" type="button" class="btn-close" data-bs-dismiss="modal">
            </button>
          </div>
          <div class="modal-body">
            <div class="container-fluid">
              <fieldset :disabled="!!self.confirmation">
                <query-fields-component ref="fields" :self="self" prefix="query" running />
              </fieldset>
              <div v-if="self.saveQuery && self.saveStatus" role="status">{{ self.saveStatus }}</div>
              <div v-if="self.confirmation" role="alert" class="alert alert-warning text-break">
                Replace “{{ self.confirmation.plan.proposed.name }}”?
                <div>Saved expression: {{ self.confirmation.plan.destination.query || '(all messages)' }}
                  · {{ describeStart(self.confirmation.plan.destination.start) }}</div>
                <div>New expression: {{ self.confirmation.plan.proposed.query || '(all messages)' }}
                  · {{ describeStart(self.confirmation.plan.proposed.start) }}</div>
              </div>
            </div>
          </div>
          <div v-if="self.confirmation" class="modal-footer">
            <button class="btn btn-sm btn-outline-dark" @click="self.cancelReplace()">Cancel</button>
            <button class="btn btn-sm btn-warning" @click="run('replace')">Replace</button>
          </div>
          <div v-else class="modal-footer">
            <button tabIndex="-1" type="reset" class="btn btn-sm btn-outline-dark" @click="self.reset()">
              Clear
            </button>
            <button tabIndex="4" type="button" class="btn btn-sm btn-outline-success"
                    @click="run('current')" :disabled="!self.valid || (self.saveQuery && !self.tabName.trim())">
              This Tab
            </button>
            <button tabIndex="5" type="submit" class="btn btn-sm btn-success"
                    @click="run('new')" :disabled="!self.valid || (self.saveQuery && !self.tabName.trim())">
              Query
            </button>
          </div>
        </div>
      </div>
      </div>
    `
};
