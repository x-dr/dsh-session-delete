/** DSH serves the client as a classic script. Keep imports inside type positions. */
type Component<Props> = import("react").ComponentType<Props>;
type Children = import("react").ReactNode;
type SessionTarget = { sessionId: string; displayTitle: string };
type Translator = (key: string, values?: Record<string, string | number>) => string;
type ClientEndpoints = import("./contracts.js").Endpoints;
type RpcResult<T> = { ok: true; value: T } | { ok: false; error?: { code?: string; message?: string } };
type ClientDisposer = () => void;
interface ClientServices {
	remoteAccess: { source(kind: "session", id: string, action: string): { getSnapshot(): boolean } };
	contextMenus: {
		register(provider: {
			id: string; target: "session"; order: number;
			observe(target: SessionTarget): unknown[];
			resolve(target: SessionTarget): {
				id: string; label: string; danger: boolean; icon: { key: string };
				separatorBefore: boolean; afterContent: boolean; run(): void;
			}[];
		}): ClientDisposer;
	};
	sessions: {
		handleSessionRemoved?(id: string): void;
		refresh?(): Promise<void>;
	};
}
interface ClientContext {
	get<K extends keyof ClientServices>(key: K): ClientServices[K] | undefined;
	effect(callback: () => ClientDisposer, label: string): void;
	connection: {
		rpc: {
			call<T>(channel: "/api", endpoint: string, payload: { args: { request: { sessionId: string } } }): Promise<RpcResult<T>>;
		};
	};
	locale: {
		register(namespace: string, locales: Record<string, Record<string, string>>): ClientDisposer;
		bind(namespace: string): Translator;
	};
	slots: {
		inject(name: string, callback: () => ClientDisposer): void;
		register<P>(slot: { name: string; id: string; order?: number; locale: string; inject: () => object }, component: Component<P>): ClientDisposer;
	};
}
interface ClientRequire {
	(name: "react"): typeof import("react");
	(name: "@deepseek-ai/dsh-client-ui-primitives"): {
		Button: Component<{ variant: "outline"; disabled: boolean; onClick(): void; children: Children }>;
		MenuItemButton: Component<{ icon: Children; danger: boolean; separatorBefore: boolean; onSelect(): void; children: Children }>;
		IconTrashOutlineRegular: Component<{ size: number }>;
		Modal: Component<{
			open: boolean; onClose(): void; closeLabel: string; title: string; description?: string;
			footer: Children; children: Children;
		}>;
	};
}
interface Window {
	__ModuleLoader__: {
		load(plugin: { id: string; factory(require: ClientRequire): { inject: string[]; apply(ctx: ClientContext): void } }): void;
	};
}
