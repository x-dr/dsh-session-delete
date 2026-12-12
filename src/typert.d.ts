// The plugin is loaded against the host's own protocol module, never a bundled copy.
declare module "@deepseek-ai/dsh-typert-protocol" {
	type Context = import("./contracts.js").HostContext;
	export class RemoteError extends Error {
		constructor(code: string, message: string, details: Record<string, unknown>);
		readonly code: string;
	}
	export class TypertRemoteService {
		constructor(ctx: Context, name: string);
		readonly ctx: Context;
	}
	export function Remote(options: string | {
		name: string;
		resources: { session: (request: import("./contracts.js").Request) => string };
	}): (method: (request: unknown) => Promise<unknown>, context: ClassMethodDecoratorContext) => void;
}
