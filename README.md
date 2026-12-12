# dsh-session-delete

English | [中文](README.zh.md)

Add **Delete session** to the DeepSeek Harness Web sidebar. This branch targets the default JSONL store in [DSH 0.3.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.1).

This fork is based on [Jaylor-Wang/dsh-tool-session-delete](https://github.com/Jaylor-Wang/dsh-tool-session-delete) v1.4.0. [x-dr/dsh-session-delete](https://github.com/x-dr/dsh-session-delete) migrates the plugin to TypeScript and TSX and adapts it to the DSH 0.3 session menu and storage APIs.

**Deletion is permanent. There is no trash or undo.** The plugin removes the selected session's log directory, projection checkpoint and workspace references. Other sessions' caches, separately stored child sessions, project files, backups, external indexes and data retained by third-party extensions are outside its scope.

![Delete session in the sidebar menu](docs/session-menu.png)

## Install this build

Copy the tarball to the machine running DSH. Run the following commands in the directory containing the file. If the previous package is installed, disable it first to avoid registering the deletion service twice.

```bash
dsh plugin --profile web add "$PWD/dsh-session-delete-1.5.0.tgz"
dsh --profile web --dump-config | grep -B1 dsh-session-delete
```

Look for the plugin's own `cordis.patch.yml` and the `dsh-session-delete` entry. Restart the existing Web service and reload the page. For a systemd deployment, restart the service that runs DSH.

You can also run `dsh plugin --profile web add "file:$PWD"` from a built checkout. The `dsh.bundle` manifest installs the patch automatically. Avoid adding a duplicate profile entry.

## Use and limitations

Right-click a session or open its `…` menu. Choose **Delete session** to inspect the log size, live state, running turns, subagents, jobs and reminders. Confirmation stays disabled until inspection succeeds. Older Web clients without the context menu service use the legacy session row slot when available.

![Confirmation with session size and activity](docs/delete-confirm-dialog.png)

- The host selects the physical log generation. The plugin recognizes dedicated directories with `session.jsonl`, `session.vN.jsonl` and their `.zstd` variants. It refuses shared SQLite storage and unverifiable paths.
- Confirmation asks DSH to archive and stop work. The plugin waits for activity to settle, flushes and detaches live entries, then verifies the target before removal. Cross-process writer detection requires host lease support.
- If stopping, flushing or locking fails, the plugin attempts to restore the original archive and pin state. Stopped work and removed reminders cannot be restored automatically.
- If the log is gone but cleanup or the sidebar update fails, the dialog reports partial completion. Refresh and check the host log before taking further action.
- Live teardown still uses DSH registry internals. Check a disposable session after each DSH upgrade before removing important data.

## Development

Use a Node.js version supported by your target DSH release. From the repository root, run the following commands.

```bash
npm ci
npm run typecheck
npm run check
npm pack
```

`npm run check` builds before running tests against the shipped JavaScript. `npm test` runs against an existing build. Tests use temporary files and simulated host services. Use an isolated DSH profile for full Web integration testing.

| File | Purpose |
| --- | --- |
| `src/index.ts` | Typert RPCs, activity checks, concurrent deletion and workspace cleanup |
| `src/artifacts.ts` | Log validation, writer lease, removal verification and checkpoint cleanup |
| `src/client.tsx` | Session menu, confirmation dialog, English and Simplified Chinese dictionaries |
| `src/*.d.ts` | Structural types for the browser, wire values and host services |
| `lib/*.js` | Generated runtime files shipped with the package |

Edit `src/`, rebuild and include the matching `lib/` output in your change. The host loads an ESM service. The browser receives a classic script registered through `window.__ModuleLoader__`. React and the DSH packages come from the host. There are no additional runtime dependencies.

## License

Licensed under the [MIT License](LICENSE).

- Modifications © 2026 x-dr
- Original work © 2026 Jaylor-Wang
