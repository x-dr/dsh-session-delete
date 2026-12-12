/** JSON values shared by the host RPCs and the raw Web client. */
export interface Request {
	sessionId: string;
}
export interface Activity {
	kind: string;
	count: number;
	items: { id: string; label: string | null }[];
}
export interface Details extends Request {
	live: boolean;
	cwd: string | null;
	sizeBytes: number | null;
	activity: Activity[];
}
export interface DeleteResult extends Request {
	deleted: boolean;
	removed: { log: boolean; projectionCache: boolean; orphanedProjectionCaches: string[] };
	warnings: string[];
}
export interface Endpoints {
	describe: Details;
	deleteSession: DeleteResult;
}

/** Structural subset of the DSH host. Optional internals are checked before use. */
export interface Header {
	id: string;
	cwd?: string;
	createdAt?: number;
}
interface Location {
	kind?: string;
	path: string;
}
export interface Snapshot {
	header: Header;
	sizeBytes?: number;
	location?: Location;
}
export interface Live {
	header: Header;
	data?: { close(): Promise<void> };
}
export interface Persistence {
	root?: string;
	stat(id: string): Promise<Snapshot | undefined>;
	locate?(header: Header): Location;
	acquireWriteLease?(header: Header): Promise<{ release(): Promise<void> }>;
}
export interface Registry<T = unknown> {
	store?: ReadonlyMap<string, object>;
	get?(id: string): T | undefined;
	detachEntered?(entry: object): void;
}
export interface WorkspaceRegistry {
	archivedSessionIds?: readonly string[];
	pinnedSessionIds?: readonly string[];
	pinSession?(id: string): Promise<void>;
	archiveSession(id: string, options: { stopActivity: true }): Promise<void>;
	unarchiveSession(id: string): Promise<void>;
	unpinSession?(id: string): Promise<void>;
	list?(): Iterable<{ sessionIds: readonly string[]; detachSession(id: string): Promise<void> }>;
}
interface Services {
	agents: Registry;
	workspaceRegistry: WorkspaceRegistry;
	storageDomain: {
		config?: { backend: string; routes?: Record<string, string> };
		get(domain: string): { table(name: string): { delete(id: string): Promise<boolean> } } | undefined;
	};
	storage: { backend: { get(name: string): { root?: string } | undefined } };
	dshHomePath: (...segments: string[]) => string;
}
export type StorageFacility = Services["storageDomain"];
export interface HostContext {
	sessionPersistence: Persistence;
	sessions: Registry<Live> & {
		get(id: string): Live | undefined;
		flush(session: Live): Promise<unknown>;
	};
	logger: { warn(message: string): void };
	get<K extends keyof Services>(key: K): Services[K] | undefined;
	waterfall(event: "workspace/session-activity", request: Request, fallback: () => Promise<never[]>):
		Promise<readonly { kind: string; items?: readonly { id: string; label?: string }[] }[]>;
	parallel(event: "workspace/session-stop", request: Request): Promise<void>;
	emit?(event: "api-session/removed", id: string): void;
}
