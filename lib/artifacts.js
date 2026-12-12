import { lstat, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { RemoteError } from "@deepseek-ai/dsh-typert-protocol";
const LOG_FILE = /^session(?:\.v[1-9]\d*)?\.jsonl(?:\.zstd)?$/u;
const RETRY_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
const CACHE_DOMAIN = "session_projcache";
async function inspect(path) {
    try {
        return await lstat(path, { bigint: true });
    }
    catch (error) {
        if (error?.code === "ENOENT")
            return undefined;
        throw error;
    }
}
function unsupported() {
    return new RemoteError("delete/unsupported", "Deletion requires a dedicated DSH JSONL session directory.", {});
}
/** A snapshot can select a historical generation. Never derive a parent from an arbitrary database path. */
export async function locateLog(persistence, sessionId, stored, live) {
    const header = stored?.header ?? live?.header;
    if (header?.id !== sessionId || (live && live.header?.id !== sessionId))
        throw unsupported();
    if (live && header.createdAt !== live.header.createdAt)
        throw unsupported();
    // Older JSONL hosts and pending sessions may expose only locate(header).
    const location = stored?.location ?? persistence.locate?.(header);
    const path = location?.path;
    if ((location?.kind !== undefined && location.kind !== "jsonl") ||
        typeof path !== "string" || !isAbsolute(path) || !LOG_FILE.test(basename(path))) {
        throw unsupported();
    }
    const dir = dirname(path);
    const project = dirname(dir);
    // '$' is the only allowed RPC character escaped by DSH's encodeSegment.
    if (basename(dir) !== sessionId.replaceAll("$", "~0024") ||
        (persistence.root && resolve(persistence.root) !== dirname(project)))
        throw unsupported();
    const [parent, folder, file] = await Promise.all([inspect(project), inspect(dir), inspect(path)]);
    if ((parent && !parent.isDirectory()) || (folder && !folder.isDirectory()) ||
        (file && !file.isFile()))
        throw unsupported();
    if (!file && !live)
        throw new RemoteError("session/not-found", "The session log is missing.", {});
    return { header, path, dir, file, folder };
}
/** Retry Windows locks, but never repeat a recursive delete against a replacement directory. */
export async function removeLog(persistence, target, stillLive, onReleaseError) {
    const { header, dir, path, folder, file } = target;
    if (!file || !folder)
        throw new RemoteError("delete/failed", "No session log was materialized.", {});
    // The JSONL provider's own lease detects a writer in another Harness process.
    const lease = await persistence.acquireWriteLease?.(header);
    try {
        for (let attempt = 0;; attempt++) {
            const [current, log] = await Promise.all([inspect(dir), inspect(path)]);
            if (stillLive() || current?.dev !== folder.dev || current.ino !== folder.ino ||
                log?.dev !== file.dev || log.ino !== file.ino || log.size !== file.size || log.mtimeNs !== file.mtimeNs) {
                throw new RemoteError("delete/changed", "The session changed. Reopen the confirmation dialog.", {});
            }
            try {
                await rm(dir, { recursive: true });
                break;
            }
            catch (error) {
                if (attempt >= 5 || !RETRY_CODES.has(error?.code ?? ""))
                    throw error;
                await sleep(150);
            }
        }
        for (let attempt = 0; attempt < 6; attempt++) {
            if (!(await inspect(dir)))
                return;
            await sleep(150);
        }
        throw new RemoteError("delete/failed", "The session directory is still on disk.", {});
    }
    finally {
        try {
            await lease?.release();
        }
        catch (error) {
            onReleaseError(error);
        }
    }
}
/** Only use the host's configured storage root. Never infer a different user's home. */
function cacheDirectory(ctx, facility) {
    const backend = facility?.config?.routes?.[CACHE_DOMAIN] ?? facility?.config?.backend;
    if (backend && backend !== "json")
        return;
    const root = ctx.get("storage")?.backend?.get("json")?.root;
    if (root)
        return join(resolve(root), CACHE_DOMAIN, "sessions");
    const homePath = ctx.get("dshHomePath");
    if (typeof homePath === "function")
        return homePath("storages", CACHE_DOMAIN, "sessions");
}
/** Domain deletes run behind the final put queued synchronously by session/disposed. */
export async function removeProjectionCache(ctx, sessionId) {
    const facility = ctx.get("storageDomain");
    const domain = facility?.get(CACHE_DOMAIN);
    const removed = await domain?.table("sessions").delete(sessionId);
    const dir = cacheDirectory(ctx, facility);
    if (!dir || !isAbsolute(dir))
        return removed === true;
    // A stale on-disk document can be absent from the domain's in-memory index.
    const path = join(dir, sessionId + ".json");
    if (!(await inspect(path)))
        return removed === true;
    for (const parent of [dirname(dirname(dir)), dirname(dir), dir]) {
        if (!(await inspect(parent))?.isDirectory())
            throw unsupported();
    }
    await rm(path, { force: true });
    return true;
}
