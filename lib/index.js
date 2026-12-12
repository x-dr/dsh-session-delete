var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
/** Typert host service for the sidebar's permanent deletion dialog. */
import { setTimeout as sleep } from "node:timers/promises";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { locateLog, removeLog, removeProjectionCache } from "./artifacts.js";
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_$.-]{0,127}$/u;
// Typert discovers JS plugins via prototype markers. The Gateway checks the
// exact session resource, including when the browser has limited remote access.
function sessionRemote(method) {
    try {
        return Remote({ name: method, resources: { session: (request) => request?.sessionId } });
    }
    catch (error) {
        // String-only decorators in older Typert releases.
        if (!(error instanceof TypeError) || !error.message.includes("decorator context is missing"))
            throw error;
        return Remote(method);
    }
}
function sessionIdOf(request) {
    const sessionId = request && typeof request === "object" && "sessionId" in request ? request.sessionId : null;
    if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) {
        throw new RemoteError("delete/invalid-request", "a session id must be transport-safe: letters, digits, `_`, `$`, `.` and `-`, starting with a letter or digit", {
            sessionId: typeof sessionId === "string" ? sessionId : null
        });
    }
    return sessionId;
}
async function activityOf(ctx, sessionId) {
    const entries = await ctx.waterfall("workspace/session-activity", { sessionId }, () => Promise.resolve([]));
    return [...entries].map(({ kind, items }) => ({
        kind: String(kind),
        // DSH reports a running turn as { kind: "turn" }, without an item list.
        count: items?.length ?? 1,
        items: (items ?? []).map(item => ({
            id: String(item.id),
            label: typeof item.label === "string" ? item.label : null
        }))
    })).filter(entry => entry.count > 0);
}
async function stopActivity(ctx, sessionId, archived) {
    // New archive transitions dispatch stop internally. An already archived
    // session skips that step. Older registries may not expose membership.
    if (archived !== false)
        await ctx.parallel("workspace/session-stop", { sessionId });
    // Cancellation is asynchronous. Wait for actual work, not a fixed delay
    // on every idle session. Never unlink while an activity is still running.
    for (let attempt = 0; attempt <= 30; attempt++) {
        if (!(await activityOf(ctx, sessionId)).length)
            return;
        if (attempt < 30)
            await sleep(100);
    }
    throw new RemoteError("delete/busy", "Session activity has not stopped. Try again when it is idle.", { sessionId });
}
function liveEntry(service, sessionId, required) {
    const entry = service?.store?.get(sessionId);
    if ((!entry && (required || service?.get?.(sessionId))) ||
        (entry && typeof service?.detachEntered !== "function")) {
        throw new RemoteError("delete/unsupported", "This host cannot release the live session safely.", { sessionId });
    }
    return entry;
}
let SessionDeleteService = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _describe_decorators;
    let _deleteSession_decorators;
    return class SessionDeleteService extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _describe_decorators = [sessionRemote("describe")];
            _deleteSession_decorators = [sessionRemote("deleteSession")];
            __esDecorate(this, null, _describe_decorators, { kind: "method", name: "describe", static: false, private: false, access: { has: obj => "describe" in obj, get: obj => obj.describe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _deleteSession_decorators, { kind: "method", name: "deleteSession", static: false, private: false, access: { has: obj => "deleteSession" in obj, get: obj => obj.deleteSession }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        static inject = ["sessionPersistence", "sessions", "storageDomain"];
        pending = (__runInitializers(this, _instanceExtraInitializers), new Map());
        constructor(ctx) {
            super(ctx, "sessionDelete");
        }
        async inspect(sessionId) {
            const { sessionPersistence, sessions } = this.ctx;
            const stored = await sessionPersistence.stat(sessionId);
            const live = sessions.get(sessionId);
            if (!stored && !live) {
                throw new RemoteError("session/not-found", `no session '${sessionId}'`, { sessionId });
            }
            const agentRegistry = this.ctx.get("agents");
            const agent = liveEntry(agentRegistry, sessionId, false);
            const session = liveEntry(sessions, sessionId, !!live);
            const target = await locateLog(sessionPersistence, sessionId, stored, live);
            return { stored, live, target, agentRegistry, agent, session };
        }
        async describe(request) {
            const sessionId = sessionIdOf(request);
            const { stored, live, target } = await this.inspect(sessionId);
            return {
                sessionId,
                live: !!live,
                cwd: target.header.cwd ?? null,
                sizeBytes: stored?.sizeBytes ?? (target.file ? Number(target.file.size) : null),
                activity: await activityOf(this.ctx, sessionId)
            };
        }
        // Two tabs can confirm the same id concurrently. Only one lifecycle may
        // own its archive, writer, and files. Failed attempts remain retryable.
        async deleteSession(request) {
            const sessionId = sessionIdOf(request);
            const existing = this.pending.get(sessionId);
            if (existing)
                return existing;
            const work = this.performDelete(sessionId).finally(() => this.pending.delete(sessionId));
            this.pending.set(sessionId, work);
            return work;
        }
        async deleteLog(sessionId, state, warn) {
            const { sessions, sessionPersistence } = this.ctx;
            const { live, agentRegistry, agent, session, target } = state;
            let current = target;
            if (live) {
                await sessions.flush(live);
                // A pending writer may have materialized its first generation on flush.
                const stored = await sessionPersistence.stat(sessionId);
                current = await locateLog(sessionPersistence, sessionId, stored, live);
                if (!current.file || current.dir !== target.dir ||
                    (target.file && (target.file.ino !== current.file.ino || target.file.dev !== current.file.dev))) {
                    throw new RemoteError("delete/changed", "Could not confirm the flushed session log.", { sessionId });
                }
            }
            if (sessions.store?.get(sessionId) !== session || agentRegistry?.store?.get(sessionId) !== agent) {
                throw new RemoteError("delete/changed", "The session was reopened during deletion.", { sessionId });
            }
            // The disposal event queues the final checkpoint and closes the JSONL
            // writer. Await its idempotent close before requesting the disk lease.
            if (agent)
                agentRegistry.detachEntered(agent);
            if (session)
                sessions.detachEntered(session);
            await live?.data?.close?.();
            await removeLog(sessionPersistence, current, () => !!sessions.get(sessionId), error => warn("lease", error));
        }
        async performDelete(sessionId) {
            const ctx = this.ctx;
            const state = await this.inspect(sessionId);
            const registry = ctx.get("workspaceRegistry");
            const archived = registry?.archivedSessionIds?.includes(sessionId);
            const pinned = registry?.pinnedSessionIds?.includes(sessionId);
            const warnings = [];
            const warn = (name, error) => {
                warnings.push(name);
                ctx.logger.warn(`session-delete: ${name} cleanup for '${sessionId}' failed: ${String(error)}`);
            };
            if (registry && !archived)
                await registry.archiveSession(sessionId, { stopActivity: true });
            try {
                await stopActivity(ctx, sessionId, archived);
                await this.deleteLog(sessionId, state, warn);
            }
            catch (error) {
                // A rejected flush or a contended lease must not silently leave an
                // originally visible session archived. Never restore an older archive.
                if (registry && archived === false) {
                    try {
                        await registry.unarchiveSession(sessionId);
                        if (pinned)
                            await registry.pinSession?.(sessionId);
                    }
                    catch (restoreError) {
                        warn("restore", restoreError);
                    }
                }
                throw error;
            }
            // The log is already gone. Report partial cleanup separately so the
            // browser never asks the user to retry a completed permanent deletion.
            const cleanup = async (name, action) => {
                try {
                    return await action();
                }
                catch (error) {
                    warn(name, error);
                }
            };
            const projectionCache = await cleanup("projectionCache", () => removeProjectionCache(ctx, sessionId));
            if (registry) {
                await cleanup("workspaces", async () => {
                    for (const workspace of registry.list?.() ?? []) {
                        if (workspace.sessionIds.includes(sessionId)) {
                            await cleanup("workspace", () => workspace.detachSession(sessionId));
                        }
                    }
                });
                await cleanup("pin", () => registry.unpinSession?.(sessionId));
                await cleanup("archive", () => registry.unarchiveSession(sessionId));
            }
            if (!state.live)
                await cleanup("notification", () => ctx.emit?.("api-session/removed", sessionId));
            return {
                sessionId,
                deleted: true,
                removed: { log: true, projectionCache: projectionCache === true, orphanedProjectionCaches: [] },
                warnings
            };
        }
    };
})();
export { SessionDeleteService, SessionDeleteService as default };
