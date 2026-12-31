import {
	allow, constant, contribute, deny, PI_WORKSPACE, reportError, SelectionList,
	untilAborted, uuidv7, Workspace, type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Activity } from "./activity.ts";
import { headings, plain, publishable } from "./milestone.ts";
import { feedPlugin, type RoamFacetHost } from "./plugin.ts";
import { workspaceOfSession } from "./server/access.ts";
import { postingEnabled } from "./server/kind.ts";
import { sessionActor } from "./server/sessions.ts";
import type { FeedService } from "./server/store.ts";

export const Projects = feedPlugin.selection("projects", { kinds: [Project], depth: "everything", sort: [] });

export function serveActivity(host: RoamFacetHost, service: () => FeedService) {
	// Roam mints workspace UUIDv7s on this server. Ignore existing, renamed and restored projects.
	const since = uuidv7();
	contribute(host, feedPlugin.id("project-list"), self => {
		const runtime = self.registry(ServerRuntime);
		const persons = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
		self.onLive(ctx => runtime.value.host.root(async root => {
			const places = await root.get(SelectionList, {
				screen: feedPlugin.id("activity"), selection: Projects.name, workspace: PI_WORKSPACE,
			});
			const seen = new Set<WorkspaceId>();
			const watch = await places.list.watch(root);
			async function scan() {
				for (const { row } of watch.value.rows) {
					const workspace = row as WorkspaceId;
					if (workspace <= since || seen.has(workspace)) continue;
					seen.add(workspace);
					try {
						await runtime.value.host.root(async call => {
							if (!await postingEnabled(workspace, call) || persons.value.length !== 1) return;
							await service().compose({ kind: "server" }, {
								id: "routine:project-activity", kind: "routine", name: "Project activity",
								handle: "projects", about: "Automatic project milestones", face: "",
							}, {
								workspace, text: "Created a new project. #project", skipUnfurl: true,
								requestId: "created:" + workspace,
							}, {}, call);
						}, root);
					} catch (error) {
						reportError("Feed: project creation not published", error, root);
					}
				}
				if (watch.value.moreAfter) await places.more(root);
			}
			watch.start(scan);
			try { await scan(); await untilAborted(root); }
			finally { await watch.stop(); }
		}, ctx));
	});

	host.serve(Activity, (_params, _principal, { session }, self) => {
		const runtime = self.registry(ServerRuntime);
		const persons = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
		return {
			publish: ({ kind, summary, run }, ctx) => runtime.value.host.root(async root => {
				if (kind === "work" && session <= since) return null;
				const own = workspaceOfSession(session);
				const here = (await root.get(Workspace, { workspace: own })).info;
				const info = here.value;
				if (!info.present || info.private || info.kind !== SessionWorkspace.name || !info.parent) return null;
				const workspace = info.parent;
				const project = (await root.get(Workspace, { workspace })).info;
				if (project.value.kind !== Project.name || !project.value.present) return null;
				const feed = service();
				if (!await postingEnabled(own, root) || !await postingEnabled(workspace, root) || await feed.sessionBot(session, root)) return null;
				if (persons.value.length !== 1 || here.value.parent !== workspace || !here.value.present || here.value.private || !project.value.present) return null;
				const title = kind === "work" ? "Work thread started" : headings[kind];
				const detail = kind === "work" ? "" : plain(summary);
				// Don't post an empty update if redaction removed the evidence or owner action.
				if (kind !== "work" && !publishable(kind, detail)) return null;
				await feed.compose({ kind: "session", session, topLevel: true },
					sessionActor(session, info.name), {
						workspace, text: title + (detail ? ": " + detail : "") + "\n#" + kind,
						skipUnfurl: true, requestId: "activity:" + session + ":" + (kind === "work" ? "start" : run),
					}, { sourceSession: session }, root);
				return null;
			}, ctx),
		};
	}, {
		admit: (_params, principal) => constant(principal.kind === "worker" ?
			allow({ session: principal.session }) : deny("Session workers only")),
	});
}
