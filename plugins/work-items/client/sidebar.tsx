import {
  type PluginSidebarViewProps,
  useAgents,
  usePaseo,
  useProject,
  useProjects,
  useRpc,
  useTranslation,
  useWorkspace,
  useWorkspaces,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { ProviderIcon } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, ScrollView, Text, View } from "react-native";
import { updateExternalWorkItem } from "../shared/work-items.js";
import { useNow, useTaskGroups } from "./live.js";
import { messages } from "./messages.js";
import type { TaskRow } from "./tasks.js";

type Theme = PluginSidebarViewProps["theme"];
// useWorkspace needs a ref every render; this one matches nothing.
const NO_WORKSPACE = "";

function useStyles(theme: Theme) {
  const c = theme.colors;
  return useMemo(
    () => ({
      root: { flex: 1 },
      seg: {
        flexDirection: "row" as const,
        marginHorizontal: 12,
        marginTop: 8,
        marginBottom: 4,
        padding: 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: c.border,
      },
      segItem: { flex: 1, alignItems: "center" as const, paddingVertical: 4, borderRadius: 999 },
      segItemOn: {
        flex: 1,
        alignItems: "center" as const,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: c.surface2,
      },
      segText: { fontSize: 12, color: c.foregroundMuted },
      segTextOn: { fontSize: 12, color: c.foreground },
      heading: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingHorizontal: 12,
        paddingTop: 12,
        paddingBottom: 4,
      },
      headingText: { fontSize: 11, color: c.foregroundMuted },
      row: { flexDirection: "row" as const, gap: 10, paddingHorizontal: 12, paddingVertical: 7 },
      rowOn: {
        flexDirection: "row" as const,
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 7,
        backgroundColor: c.surface2,
      },
      body: { flex: 1, minWidth: 0 },
      line: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      title: { flex: 1, fontSize: 12, lineHeight: 16, color: c.foreground },
      meta: { fontSize: 11, color: c.foregroundMuted },
      wait: { fontSize: 11, color: c.statusWarning },
      danger: { fontSize: 11, color: c.statusDanger },
      track: {
        height: 3,
        borderRadius: 2,
        backgroundColor: c.border,
        overflow: "hidden" as const,
        marginTop: 5,
      },
      acts: { flexDirection: "row" as const, gap: 6, marginTop: 6 },
      btn: {
        paddingHorizontal: 10,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: c.surface2,
      },
      btnPrimary: {
        paddingHorizontal: 10,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: c.foreground,
      },
      btnText: { fontSize: 11, color: c.foreground },
      btnTextPrimary: { fontSize: 11, color: c.surface0 },
      empty: { paddingHorizontal: 12, paddingVertical: 8, fontSize: 12, color: c.foregroundMuted },
      dot: { width: 6, height: 6, borderRadius: 3 },
    }),
    [c],
  );
}
type Styles = ReturnType<typeof useStyles>;

/** Provider mark with a spinning ring while the agent works. */
function Avatar({
  provider,
  running,
  theme,
}: {
  provider: string | null;
  running: boolean;
  theme: Theme;
}) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!running) return;
    // ponytail: plain Animated loop; move to Paseo's shared indicator clock if plugins get it.
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [running, spin]);
  const box = useMemo(
    () => ({
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: theme.colors.surface2,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      marginTop: 1,
    }),
    [theme],
  );
  const ring = useMemo(
    () => ({
      position: "absolute" as const,
      top: -2,
      left: -2,
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: "transparent",
      borderTopColor: theme.colors.accent,
      transform: [
        { rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) },
      ],
    }),
    [theme, spin],
  );
  const glyph = useMemo(() => ({ fontSize: 9, color: theme.colors.foregroundMuted }), [theme]);
  return (
    <View style={box}>
      {running ? <Animated.View style={ring} /> : null}
      {provider ? (
        <ProviderIcon provider={provider} size={12} />
      ) : (
        <Text style={glyph}>{">_"}</Text>
      )}
    </View>
  );
}

function minutes(since: string, now: number): string {
  const m = Math.max(0, Math.floor((now - Date.parse(since)) / 60000));
  if (m < 60) return `${m}′`;
  if (m < 1440) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
  return `${Math.floor(m / 1440)}d`;
}

function useReasonText(row: TaskRow): string | null {
  const { t } = useTranslation(messages);
  if (!row.reason) return null;
  if (row.reason === "permission") {
    if (!row.permission) return null;
    const risk = t(`tasks.risk.${row.permission.risk}`);
    return `${t("tasks.reason.permission", { tool: row.permission.tool })} · ${risk}`;
  }
  if (row.reason === "error" && row.error) return row.error;
  return t(`tasks.reason.${row.reason}`);
}

/** In-row answers. A destructive request is never approved from a list: open the session. */
function RowActions({ row, styles }: { row: TaskRow; styles: Styles }) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const updateItem = useRpc(updateExternalWorkItem);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error("Work items: task action failed", error);
    } finally {
      setBusy(false);
    }
  }, []);
  const respond = useCallback(
    (behavior: "allow" | "deny") =>
      void run(() =>
        paseo.agents.ref(row.agentId ?? "").respondToPermission({
          requestId: row.permission?.requestId ?? "",
          response:
            behavior === "allow" ? { behavior } : { behavior, message: t("tasks.deniedHere") },
        }),
      ),
    [paseo, row, run, t],
  );
  const allow = useCallback(() => respond("allow"), [respond]);
  const deny = useCallback(() => respond("deny"), [respond]);
  const accept = useCallback(
    () => void run(() => updateItem({ id: row.itemId ?? "", status: "done" })),
    [run, updateItem, row.itemId],
  );

  if (row.reason === "permission" && row.permission && row.permission.risk < 3) {
    return (
      <View style={styles.acts}>
        <Pressable disabled={busy} onPress={allow} style={styles.btnPrimary}>
          <Text style={styles.btnTextPrimary}>{t("tasks.allow")}</Text>
        </Pressable>
        <Pressable disabled={busy} onPress={deny} style={styles.btn}>
          <Text style={styles.btnText}>{t("tasks.deny")}</Text>
        </Pressable>
      </View>
    );
  }
  if (row.reason === "review" && row.itemId) {
    return (
      <View style={styles.acts}>
        <Pressable disabled={busy} onPress={accept} style={styles.btnPrimary}>
          <Text style={styles.btnTextPrimary}>{t("tasks.accept")}</Text>
        </Pressable>
      </View>
    );
  }
  return null;
}

/** Minutes waited, or steps done while running. */
function Corner({ row, styles, now }: { row: TaskRow; styles: Styles; now: number }) {
  if (row.reason) return <Text style={styles.wait}>{minutes(row.since, now)}</Text>;
  if (!row.progress?.total) return null;
  return (
    <Text style={styles.meta}>
      {row.progress.done}/{row.progress.total}
    </Text>
  );
}

function Progress({ row, styles, theme }: { row: TaskRow; styles: Styles; theme: Theme }) {
  const total = row.progress?.total ?? 0;
  const fill = useMemo(
    () => ({
      height: "100%" as const,
      width: `${total ? ((row.progress?.done ?? 0) / total) * 100 : 0}%` as const,
      backgroundColor: theme.colors.accent,
    }),
    [row.progress, total, theme],
  );
  if (row.reason || !total) return null;
  return (
    <View style={styles.track}>
      <View style={fill} />
    </View>
  );
}

function detailStyle(row: TaskRow, styles: Styles) {
  if (row.reason === "error") return styles.danger;
  return row.reason ? styles.wait : styles.meta;
}

function Row({
  row,
  view,
  styles,
  now,
}: {
  row: TaskRow;
  view: PluginSidebarViewProps;
  styles: Styles;
  now: number;
}) {
  // A sidebar view spans hosts, so entities are reached through refs, not host-local ids.
  const [agentRef] = useAgents({ where: (agent) => agent.id === row.agentId });
  const [workspaceRef] = useWorkspaces({ where: (ws) => ws.id === row.workspaceId });
  const workspace = useWorkspace(workspaceRef ?? NO_WORKSPACE, (ws) => ({
    ref: ws.ref,
    label: `${ws.projectDisplayName} / ${ws.title ?? ws.name}`,
  }));
  const reasonText = useReasonText(row);
  const open = useCallback(() => {
    if (agentRef) view.navigation.openAgent(agentRef);
    else if (workspace) view.navigation.openWorkspace(workspace.ref);
  }, [agentRef, workspace, view.navigation]);
  const active = !!agentRef && view.active.agent?.key === agentRef.key;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.title}
      onPress={open}
      style={active ? styles.rowOn : styles.row}
    >
      <Avatar provider={row.provider} running={!row.reason} theme={view.theme} />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.title}>
            {row.title}
          </Text>
          <Corner row={row} styles={styles} now={now} />
        </View>
        <Text numberOfLines={1} style={detailStyle(row, styles)}>
          {reasonText ?? row.step ?? workspace?.label ?? ""}
        </Text>
        <Progress row={row} styles={styles} theme={view.theme} />
        <RowActions row={row} styles={styles} />
      </View>
    </Pressable>
  );
}

function Heading({ text, color, styles }: { text: string; color: string; styles: Styles }) {
  const dot = useMemo(() => ({ ...styles.dot, backgroundColor: color }), [styles.dot, color]);
  return (
    <View style={styles.heading}>
      <View style={dot} />
      <Text accessibilityRole="header" style={styles.headingText}>
        {text}
      </Text>
    </View>
  );
}

function TaskList({ view, styles }: { view: PluginSidebarViewProps; styles: Styles }) {
  const { t } = useTranslation(messages);
  const { waiting, running } = useTaskGroups();
  const now = useNow(30000);
  const c = view.theme.colors;
  return (
    <>
      <Heading
        text={t("tasks.waiting", { count: waiting.length })}
        color={c.statusWarning}
        styles={styles}
      />
      {waiting.length === 0 ? <Text style={styles.empty}>{t("tasks.allClear")}</Text> : null}
      {waiting.map((row) => (
        <Row key={row.key} row={row} view={view} styles={styles} now={now} />
      ))}
      <Heading
        text={t("tasks.running", { count: running.length })}
        color={c.accent}
        styles={styles}
      />
      {running.length === 0 ? <Text style={styles.empty}>{t("tasks.idle")}</Text> : null}
      {running.map((row) => (
        <Row key={row.key} row={row} view={view} styles={styles} now={now} />
      ))}
    </>
  );
}

const INDICATOR_COLOR = {
  needs_input: "statusWarning",
  attention: "statusWarning",
  failed: "statusDanger",
  running: "accent",
} as const;

function WorkspaceRow({
  reference,
  view,
  styles,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  styles: Styles;
}) {
  const ws = useWorkspace(reference, (w) => ({ name: w.title ?? w.name, indicator: w.indicator }));
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [view.navigation, reference],
  );
  const key = ws ? INDICATOR_COLOR[ws.indicator as keyof typeof INDICATOR_COLOR] : undefined;
  const dot = useMemo(
    () => ({ ...styles.dot, backgroundColor: key ? view.theme.colors[key] : "transparent" }),
    [styles.dot, key, view.theme],
  );
  if (!ws) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={ws.name}
      onPress={open}
      style={view.active.workspace?.key === reference.key ? styles.rowOn : styles.row}
    >
      <Text numberOfLines={1} style={styles.title}>
        {ws.name}
      </Text>
      <View style={dot} />
    </Pressable>
  );
}

function ProjectGroup({
  reference,
  view,
  styles,
}: {
  reference: ProjectRef;
  view: PluginSidebarViewProps;
  styles: Styles;
}) {
  const workspaces = useWorkspaces({
    where: (w) => w.project.key === reference.key && !w.background,
    orderBy: "name",
  });
  const name = useProject(reference, (p) => p.displayName) ?? "";
  if (workspaces.length === 0) return null;
  return (
    <View>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.headingText}>
          {name}
        </Text>
      </View>
      {workspaces.map((ws) => (
        <WorkspaceRow key={ws.key} reference={ws} view={view} styles={styles} />
      ))}
    </View>
  );
}

function WorkspaceList({ view, styles }: { view: PluginSidebarViewProps; styles: Styles }) {
  const projects = useProjects({ orderBy: "displayName" });
  return (
    <>
      {projects.map((project) => (
        <ProjectGroup key={project.key} reference={project} view={view} styles={styles} />
      ))}
    </>
  );
}

/**
 * Replaces the sidebar while you work: what waits on you, what is running, and a plain workspace
 * list so choosing this view does not cost you navigation.
 */
export function TasksSidebarView(view: PluginSidebarViewProps) {
  const { t } = useTranslation(messages);
  const styles = useStyles(view.theme);
  const [tab, setTab] = useState<"tasks" | "workspaces">("tasks");
  const { waiting } = useTaskGroups();
  const showTasks = useCallback(() => setTab("tasks"), []);
  const showWorkspaces = useCallback(() => setTab("workspaces"), []);
  return (
    <View style={styles.root}>
      <View style={styles.seg}>
        <Pressable onPress={showTasks} style={tab === "tasks" ? styles.segItemOn : styles.segItem}>
          <Text style={tab === "tasks" ? styles.segTextOn : styles.segText}>
            {waiting.length ? t("tasks.tabWaiting", { count: waiting.length }) : t("tasks.tab")}
          </Text>
        </Pressable>
        <Pressable
          onPress={showWorkspaces}
          style={tab === "workspaces" ? styles.segItemOn : styles.segItem}
        >
          <Text style={tab === "workspaces" ? styles.segTextOn : styles.segText}>
            {t("tasks.workspaces")}
          </Text>
        </Pressable>
      </View>
      <ScrollView>
        {tab === "tasks" ? (
          <TaskList view={view} styles={styles} />
        ) : (
          <WorkspaceList view={view} styles={styles} />
        )}
      </ScrollView>
    </View>
  );
}
