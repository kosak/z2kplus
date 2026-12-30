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

import {SavedQueriesViewModel, SavePlan} from "./saved_queries_viewmodel";
import {Draft} from "../../shared/protocol/saved_query";
import {SearchOrigin, ZgramId} from "../../shared/protocol/zephyrgram";
import {staticFail} from "../../shared/utility";
import {RateLimiter} from "../../shared/rate_limiter";
import {magicConstants} from "../../shared/magic_constants";
import {dresponses} from "../../shared/protocol/message/dresponse";
import AckSyntaxCheck = dresponses.AckSyntaxCheck;
import {InitialQuery} from "../InitialQuery";
const moment = require("moment")

// Strings because these are accessed by the HTML
export enum StartAt { Begin = "Begin", End = "End", ZgramId = "ZgramId", Timestamp = "Timestamp" }
export function describeStart(origin: SearchOrigin) {
    return origin.acceptVisitor<string>({
        visitEnd: () => "End",
        visitZgramId: id => "Zgram ID " + id.raw,
        visitTimestamp: seconds => "Timestamp " + seconds + " (" + new Date(seconds * 1000).toLocaleString() + ")"
    });
}

enum Validity { Invalid, Unknown, Valid }

interface QueryOwner {
    tabName: string;
    savedQueriesViewModel: SavedQueriesViewModel;
    performSyntaxCheck(query: string): void;
    openNewQuery(query: InitialQuery, name: string): void;
    openCurrentQuery(query: InitialQuery, name: string): void;
    renameTab(name: string): void;
}

type Target = "current" | "new";

export class QueryViewModel {
    saveQuery = false;
    confirmation?: {plan: SavePlan; target: Target};
    saveError = "";
    private epoch = 0;
    private timestamp?: {text: string; seconds: number};
    tabName: string;
    query: string;
    startAt: StartAt;
    specifiedZgramId: string;
    specifiedTimestamp: string;
    lastValidation: AckSyntaxCheck;
    private activeQuery: QueryInfo | undefined;
    private readonly rateLimiter: RateLimiter;

    constructor(private readonly owner: QueryOwner) {
        this.rateLimiter = new RateLimiter(magicConstants.parseCheckIntervalMsec);
        this.reset();
    }

    reset() {
        this.saveQuery = false;
        this.cancelReplace();
        this.timestamp = undefined;
        this.tabName = "";
        this.query = "";
        this.startAt = StartAt.End;
        this.specifiedZgramId = "";
        this.specifiedTimestamp = "";
        this.lastValidation = new AckSyntaxCheck("", true, "");
    }

    resetToIq(iq: InitialQuery) {
        this.reset();
        this.tabName = this.owner.tabName;
        this.query = iq.toQueryString();
        this.setOrigin(iq.searchOrigin);
        // Compare with the values displayed by the form, including formatted timestamps.
        this.activeQuery = this.formatSubscribeMessage();
    }

    private setTimestamp(seconds: number) {
        this.specifiedTimestamp = moment.unix(seconds).format("lll");
        this.timestamp = {text: this.specifiedTimestamp, seconds};
    }

    resetToSaved(draft: Draft) {
        this.reset();
        this.tabName = draft.name;
        this.query = draft.query;
        this.setOrigin(draft.start);
    }

    private setOrigin(origin: SearchOrigin) {
        origin.acceptVisitor<void>({
            visitEnd: () => { this.startAt = StartAt.End; },
            visitTimestamp: seconds => {
                this.startAt = StartAt.Timestamp;
                this.setTimestamp(seconds);
            },
            visitZgramId: id => {
                this.startAt = StartAt.ZgramId;
                this.specifiedZgramId = String(id.raw);
            }
        });
    }

    onShow() {
        this.epoch = this.owner.savedQueriesViewModel.accountEpoch;
        this.tabName = this.owner.tabName;
        this.saveQuery = false;
        this.cancelReplace();
        this.onQueryChanged(this.query);
    }

    get saveStatus() {
        return this.owner.savedQueriesViewModel.status || this.saveError;
    }

    toDraft(): Draft | undefined {
        const name = this.tabName.trim();
        const start = this.start();
        if (!name || !start || !this.valid) return undefined;
        return {name, query: this.query.trim(), start};
    }

    cancelReplace() {
        this.confirmation = undefined;
        this.saveError = "";
    }

    replaceAndRun() {
        const pending = this.confirmation;
        if (!pending) return false;
        this.cancelReplace();
        return this.run(pending.target, pending.plan);
    }

    performQuery(target: Target) {
        this.cancelReplace();
        if (!this.saveQuery) return this.run(target);
        const draft = this.toDraft();
        if (!draft) return false;
        const plan = this.owner.savedQueriesViewModel.prepareSave(draft);
        if (plan.kind === "confirm") {
            this.confirmation = {target, plan};
            return false;
        }
        return this.run(target, plan);
    }

    private run(target: Target, plan?: SavePlan) {
        const sub = this.formatSubscribeMessage();
        if (!sub || !this.valid) return false;
        if (plan && !this.owner.savedQueriesViewModel.commitSave(plan, this.epoch, true)) {
            this.saveError = "Saved queries changed. Review and try again.";
            return false;
        }
        const query = InitialQuery.ofGeneralQuery(sub.query, sub.searchOrigin);
        if (target === "new") {
            this.owner.openNewQuery(query, this.tabName);
        } else if (this.activeQuery?.query === sub.query &&
            JSON.stringify(this.activeQuery.searchOrigin.toJson()) === JSON.stringify(sub.searchOrigin.toJson())) {
            this.owner.renameTab(this.tabName);
        } else {
            this.owner.openCurrentQuery(query, this.tabName);
        }
        return true;
    }

    get validity() {
        const sub = this.formatSubscribeMessage();
        if (sub === undefined) {
            // If we can't format a subcribe message, something is wrong with our parameters.
            return Validity.Invalid;
        }
        if (sub.query === this.lastValidation.query) {
            return this.lastValidation.valid ? Validity.Valid : Validity.Invalid;
        }
        return Validity.Unknown;
    }

    // Called back from the "watch" clause of the component
    onQueryChanged(newValue: string) {
        this.rateLimiter.invoke(this, () => {
            this.owner.performSyntaxCheck(newValue.trim());
        });
    }

    onAckSyntaxCheck(ack: AckSyntaxCheck) {
        this.lastValidation = ack;
    }

    get valid() {
        return this.validity === Validity.Valid;
    }

    get invalid() {
        return this.validity === Validity.Invalid;
    }

    private formatSubscribeMessage() : QueryInfo | undefined {
        const start = this.start();
        return start && new QueryInfo(this.query.trim(), start);
    }

    private start(): SearchOrigin | undefined {
        switch (this.startAt) {
            case StartAt.Begin: return SearchOrigin.ofZgramId(new ZgramId(0));
            case StartAt.End: return SearchOrigin.ofEnd();
            case StartAt.ZgramId: {
                const text = this.specifiedZgramId.trim();
                return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ?
                    SearchOrigin.ofZgramId(new ZgramId(Number(text))) : undefined;
            }
            case StartAt.Timestamp: {
                const seconds = this.timestamp?.text === this.specifiedTimestamp ?
                    this.timestamp.seconds : moment(this.specifiedTimestamp.trim()).unix();
                return Number.isSafeInteger(seconds) && seconds >= 0 ? SearchOrigin.ofTimestamp(seconds) : undefined;
            }
            default: throw staticFail(this.startAt);
        }
    }
}

class QueryInfo {
    constructor(readonly query: string, readonly searchOrigin: SearchOrigin) {}
}
