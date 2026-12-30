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

import {QueryViewModel} from "../viewmodels/query_viewmodel";

export const queryFieldsComponent = {
    props: {self: QueryViewModel, prefix: String, running: Boolean},
    methods: {
        focus() { this.$refs.query.focus(); }
    },
    watch: {
        'self.query'(newValue: string, oldValue: string) {
            this.self.onQueryChanged(newValue);
        }
    },
    template: `
              <i><label :for="prefix + 'Expression'">Query</label></i>
              <span v-if="self.invalid" class="badge bg-danger">Parse Error</span>
              <input ref="query" :id="prefix + 'Expression'" tabIndex="1" class="form-control" placeholder="Expression" v-model="self.query">
              <label :for="prefix + 'TabName'" class="mt-2">{{ running ? 'Tab name' : 'Name' }} {{ running && !self.saveQuery ? '(optional)' : '(required)' }}</label>
              <input :id="prefix + 'TabName'" tabIndex="2" class="form-control" placeholder="Z2K Plus+"
                     v-model="self.tabName" :aria-describedby="running ? prefix + 'Help' : undefined">
              <label v-if="running" class="form-check mt-2">
                <input type="checkbox" class="form-check-input" tabindex="3" v-model="self.saveQuery">
                Save query
              </label>
              <div v-if="running" :id="prefix + 'Help'" class="form-text mb-3">
                This Tab updates the current tab. Query opens a new one.
              </div>
              <div class="row">
                <div class="col-sm-2">Start at</div>
                <div class="col-sm-10">
                  <div class="form-check form-check-inline">
                    <label class="form-check-label">
                      <input tabIndex="-1" class="form-check-input" type="radio" v-model="self.startAt" value="Begin">
                      beginning
                    </label>
                  </div>
                  <div class="form-check form-check-inline">
                    <label class="form-check-label">
                      <input tabIndex="-1" class="form-check-input" type="radio" v-model="self.startAt" value="End">
                      end
                    </label>
                  </div>
                  <div class="form-check form-check-inline">
                    <label class="form-check-label">
                      <input tabIndex="-1" class="form-check-input" type="radio" v-model="self.startAt" value="ZgramId">
                      zgram id
                    </label>
                  </div>
                  <div class="form-check form-check-inline">
                    <label class="form-check-label">
                      <input tabIndex="-1" class="form-check-input" type="radio" v-model="self.startAt"
                             value="Timestamp">
                      timestamp
                    </label>
                  </div>
                </div>
              </div>
              <div v-if="self.startAt === 'ZgramId'" class="row">
                <label class="col-sm-2" :for="prefix + 'ZgramId'">Zgram ID</label>
                <div class="col-sm-10">
                <input tabIndex="-1" type="text" :id="prefix + 'ZgramId'" v-model="self.specifiedZgramId" placeholder="ZgramId">
                </div>
              </div>
              <div v-if="self.startAt === 'Timestamp'" class="row">
                <label class="col-sm-2" :for="prefix + 'Timestamp'">Timestamp</label>
                <div class="col-sm-10">
                  <input tabIndex="-1" type="text" :id="prefix + 'Timestamp'" v-model="self.specifiedTimestamp" placeholder="Timestamp">
                </div>
              </div>
    `
};
