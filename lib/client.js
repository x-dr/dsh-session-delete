"use strict";
/** Loaded as a classic script. React and the UI primitives belong to the host. */
window.__ModuleLoader__.load({
    id: "dsh-session-delete",
    factory(require) {
        const React = require("react");
        const { Button, Modal, MenuItemButton, IconTrashOutlineRegular } = require("@deepseek-ai/dsh-client-ui-primitives");
        const NS = "sessionDelete";
        /** Simplified Chinese dictionary (the key-set source of truth). */
        const zh = {
            "menu.delete": "删除会话",
            "dialog.title": "永久删除会话？",
            "dialog.desc": "将永久删除“{title}”的会话日志和投影缓存。此操作无法撤销，也不会放入回收站。",
            "dialog.loading": "正在读取会话信息…",
            "dialog.live": "该会话仍在本机打开。删除后无法恢复。",
            "dialog.stop": "正在运行的工作会先被停止，与该会话绑定的提醒也会一并删除。",
            "dialog.reminders": "将一并删除 {n} 个提醒。",
            "dialog.size": "会话日志约 {size}。",
            "activity.aria": "将被一并删除的内容",
            "activity.turn.one": "{n} 个进行中的轮次",
            "activity.turn.other": "{n} 个进行中的轮次",
            "activity.subagent.one": "{names}",
            "activity.subagent.other": "{names}",
            "activity.job.one": "{names}",
            "activity.job.other": "{names}",
            "activity.schedule.one": "{names}",
            "activity.schedule.other": "{names}",
            "activity.other": "{n} 项其他活动",
            "close": "关闭",
            "cancel": "取消",
            "confirm": "永久删除",
            "pending": "正在删除…",
            "failed": "删除失败",
            "loadFailed": "无法读取会话，已禁用删除",
            "unsupported": "当前会话没有可安全删除的独立 JSONL 日志目录，或宿主无法释放该会话。",
            "partial": "会话日志已删除，但部分清理或列表更新未完成。请刷新页面并检查宿主日志。"
        };
        /** English dictionary, checked complete against the zh key set. */
        const en = {
            "menu.delete": "Delete session",
            "dialog.title": "Permanently delete this session?",
            "dialog.desc": "The session log and projection cache for “{title}” will be permanently deleted. This cannot be undone and nothing goes to a trash folder.",
            "dialog.loading": "Reading session details…",
            "dialog.live": "This session is still open on this machine. It cannot be reopened or restored afterwards.",
            "dialog.stop": "Any running work is stopped first, and reminders bound to the session are deleted with it.",
            "dialog.reminders": "Reminders to delete: {n}.",
            "dialog.size": "The session log is about {size}.",
            "activity.aria": "What else this removes",
            "activity.turn.one": "{n} turn in progress",
            "activity.turn.other": "{n} turns in progress",
            "activity.subagent.one": "{names}",
            "activity.subagent.other": "{names}",
            "activity.job.one": "{names}",
            "activity.job.other": "{names}",
            "activity.schedule.one": "{names}",
            "activity.schedule.other": "{names}",
            "activity.other": "Other activities: {n}",
            "close": "Close",
            "cancel": "Cancel",
            "confirm": "Delete permanently",
            "pending": "Deleting…",
            "failed": "Deletion failed",
            "loadFailed": "Cannot read session details. Deletion is disabled",
            "unsupported": "This session lacks a dedicated JSONL directory or the host cannot safely release it.",
            "partial": "The log was deleted, but cleanup or the sidebar update was incomplete. Refresh the page and check the host log."
        };
        function requestStore() {
            let value = null;
            const listeners = new Set();
            return {
                getSnapshot: () => value,
                subscribe(listener) {
                    listeners.add(listener);
                    return () => { listeners.delete(listener); };
                },
                set(next) {
                    value = next;
                    for (const listener of [...listeners])
                        listener();
                }
            };
        }
        async function callHost(ctx, method, sessionId) {
            const result = await ctx.connection.rpc.call("/api", `sessionDelete/${method}`, { args: { request: { sessionId } } });
            if (!result.ok) {
                throw Object.assign(new Error(result.error?.message ?? `Host refused ${method}`), { code: result.error?.code });
            }
            if (result.value?.sessionId !== sessionId)
                throw new Error("Unexpected session ID");
            return result.value;
        }
        function formatSize(bytes) {
            if (bytes < 1024)
                return `${bytes} B`;
            const units = ["KB", "MB", "GB"];
            let value = bytes / 1024;
            let unit = 0;
            while (value >= 1024 && unit < units.length - 1) {
                value /= 1024;
                unit++;
            }
            return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
        }
        function DeleteSessionMenuItem(props) {
            const [, setMenuOpen] = props.useMenuOpenState();
            if (!props.allowed(props.sessionId))
                return null;
            return React.createElement(MenuItemButton, { icon: React.createElement(IconTrashOutlineRegular, { size: 14 }), danger: true, separatorBefore: true, onSelect: () => {
                    setMenuOpen(false);
                    props.requestSessionDelete(props);
                } }, props.t("menu.delete"));
        }
        function activityLine(entry, t) {
            const n = entry.count ?? entry.items.length;
            const names = entry.items.map(item => item.label ?? item.id).join(", ");
            if (!["turn", "subagent", "job", "schedule"].includes(entry.kind))
                return t("activity.other", { n });
            return t(`activity.${entry.kind}.${n === 1 ? "one" : "other"}`, { n, names });
        }
        function DeleteSessionForm({ request, describeSession, deleteSession, settleDeleteRequest, t }) {
            const [details, setDetails] = React.useState(null);
            const [error, setError] = React.useState(null);
            const [status, setStatus] = React.useState("idle");
            const submitting = React.useRef(false);
            const deleting = status === "deleting";
            const partial = status === "partial";
            const { sessionId, displayTitle } = request;
            React.useEffect(() => {
                let active = true;
                describeSession(sessionId).then(value => {
                    if (active)
                        setDetails(value);
                }).catch((reason) => {
                    if (!active)
                        return;
                    if (reason instanceof Error && "code" in reason && reason.code === "delete/unsupported") {
                        setError(t("unsupported"));
                    }
                    else {
                        setError(reason instanceof Error ? reason.message : String(reason));
                    }
                });
                return () => { active = false; };
            }, [sessionId]);
            function close() {
                if (!submitting.current)
                    settleDeleteRequest();
            }
            async function confirm() {
                if (submitting.current || status !== "idle" || !details)
                    return;
                submitting.current = true;
                setStatus("deleting");
                setError(null);
                try {
                    const result = await deleteSession(sessionId);
                    if (result.warnings?.length)
                        setStatus("partial");
                    else
                        settleDeleteRequest();
                }
                catch (reason) {
                    // The target may have changed or been reopened during the call.
                    // A second attempt must start with a new inspection.
                    setStatus("failed");
                    setError(reason instanceof Error ? reason.message : String(reason));
                }
                finally {
                    submitting.current = false;
                }
            }
            const activities = details?.activity ?? [];
            const reminders = activities.filter(entry => entry.kind === "schedule")
                .reduce((sum, entry) => sum + entry.items.length, 0);
            return React.createElement(Modal, { open: true, onClose: close, closeLabel: t("close"), title: partial ? displayTitle : t("dialog.title"), description: partial ? undefined : t("dialog.desc", { title: displayTitle }), footer: React.createElement(React.Fragment, null,
                    React.createElement(Button, { variant: "outline", disabled: deleting, onClick: close }, t(partial || error ? "close" : "cancel")),
                    !partial && React.createElement(Button, { variant: "outline", disabled: status !== "idle" || !details, onClick: confirm }, t(deleting ? "pending" : "confirm"))) }, partial ? React.createElement("div", { role: "alert" }, t("partial")) : React.createElement(React.Fragment, null,
                !details && !error && React.createElement("div", { role: "status" }, t("dialog.loading")),
                details && React.createElement("ul", { "aria-label": t("activity.aria") },
                    details.live && React.createElement("li", null, t("dialog.live")),
                    React.createElement("li", null, t("dialog.stop")),
                    reminders > 0 && React.createElement("li", null, t("dialog.reminders", { n: reminders })),
                    activities.map((entry, i) => React.createElement("li", { key: i }, activityLine(entry, t)))),
                details?.sizeBytes != null && React.createElement("div", null, t("dialog.size", { size: formatSize(details.sizeBytes) })),
                deleting && React.createElement("div", { role: "status" }, t("pending")),
                error && React.createElement("div", { role: "alert" },
                    React.createElement("strong", null, t(details ? "failed" : "loadFailed")),
                    " ",
                    error)));
        }
        function DeleteSessionDialog(props) {
            const request = props.useDeleteRequest(value => value);
            return request ? React.createElement(DeleteSessionForm, { key: request.sessionId, ...props, request: request }) : null;
        }
        function apply(ctx) {
            const deleteRequest = requestStore();
            const menus = ctx.get("contextMenus");
            const access = ctx.get("remoteAccess");
            const permissions = (sessionId) => access ? ["describe", "deleteSession"].map(method => access.source("session", sessionId, `sessionDelete/${method}`)) : [];
            const allowed = (sessionId) => permissions(sessionId).every(source => source.getSnapshot());
            const requestSessionDelete = ({ sessionId, displayTitle }) => {
                if (allowed(sessionId) && !deleteRequest.getSnapshot()) {
                    deleteRequest.set({ sessionId, displayTitle: displayTitle || sessionId });
                }
            };
            ctx.effect(() => ctx.locale.register(NS, { zh, en }), "session-delete: dictionaries");
            const dialogInjected = () => ({
                hooks: { deleteRequest },
                settleDeleteRequest: () => deleteRequest.set(null),
                describeSession: (sessionId) => callHost(ctx, "describe", sessionId),
                deleteSession: async (sessionId) => {
                    const result = await callHost(ctx, "deleteSession", sessionId);
                    if (result.deleted !== true) {
                        throw new Error("The host did not confirm deletion.");
                    }
                    try {
                        const sessions = ctx.get("sessions");
                        if (sessions?.handleSessionRemoved)
                            sessions.handleSessionRemoved(sessionId);
                        else if (sessions?.refresh)
                            await sessions.refresh();
                        else
                            throw new Error("Session list unavailable");
                    }
                    catch {
                        return { ...result, warnings: [...(result.warnings ?? []), "sidebar"] };
                    }
                    return result;
                }
            });
            if (menus?.register) {
                // Structured menu contributions serve both right-click and the row's ellipsis.
                ctx.effect(() => menus.register({
                    id: "dsh-session-delete",
                    target: "session",
                    order: 700,
                    observe: ({ sessionId }) => [ctx.locale, ...permissions(sessionId)],
                    resolve: (target) => allowed(target.sessionId) ? [{
                            id: "delete",
                            label: ctx.locale.bind(NS)("menu.delete"),
                            icon: { key: "workspace.delete" },
                            danger: true,
                            afterContent: true,
                            separatorBefore: true,
                            run: () => requestSessionDelete(target)
                        }] : []
                }), "session-delete: session menu");
            }
            else {
                // Earlier Web clients only have the component slot.
                ctx.slots.inject("sidebar.workspaces.session.menu.item", () => ctx.slots.register({
                    name: "sidebar.workspaces.session.menu.item",
                    id: "dsh-session-delete",
                    order: 500,
                    locale: NS,
                    inject: () => ({ requestSessionDelete, allowed })
                }, DeleteSessionMenuItem));
            }
            ctx.slots.inject("shell.overlay", () => ctx.slots.register({
                name: "shell.overlay",
                id: "dsh-session-delete",
                locale: NS,
                inject: dialogInjected
            }, DeleteSessionDialog));
        }
        return { inject: ["slots", "locale", "connection"], apply };
    }
});
