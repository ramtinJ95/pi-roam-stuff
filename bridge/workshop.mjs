import { join } from "node:path";

// Fixed examples of native Roam code-mode scripts. The guide can request only
// these actions; model-backed sessions use the project prompts instead.
export const briefing = "Workshop exercise: inspect the playground on second. Ask for a title, then return the inspection result. No edits to the seed.";
const manager = [
  "const {name, model} = await tools.pi__sessions__session__config({});",
  "const places = await tools.pi__things__workspace__workspaces({kind:'pi__coding__project'});",
  "const matches = places.filter(p => p.name === 'Workshop' && p.role === 'editor');",
  "if (name !== 'workshop_pm' || model?.model !== 'workshop-guide' || matches.length !== 1) throw Error('Run in workshop_pm with Editor in Workshop and the scripted guide.');",
  "const workspace = matches[0].workspace;",
];

export function menu() {
  const project = 'Card([Title("Manage a project"), Text("Open a work thread, follow the scout on its Board, then name the inspection in Ask.", "sm"), Button("Start a work thread", @ToAssistant("demo project"))])';
  const decision = 'Card([Title("Make a decision"), Text("Name a scripted inspection through Ask → Review questions.", "sm"), Button("Ask me in Inbox", @ToAssistant("demo inbox"), "outline")])';
  const terminal = 'Card([Title("Take the terminal"), Text("Start an inspection. Open + → Rex Workers for the takeover command and type a title in the same Rex terminal.", "sm"), Button("Start a Rex inspection", @ToAssistant("demo second"), "outline")])';
  return [
    "const {name} = await tools.pi__sessions__session__config({});",
    "const cards = " + JSON.stringify([decision, terminal]) + ";",
    "if (name === 'workshop_pm') cards.unshift(" + JSON.stringify(project) + ");",
    "const card = 'root = Col([' + cards.join(', ') + '], 3)';",
    "console.log(await tools.howaboua__cards__tools__draw({card}));",
  ].join("\n");
}

export function openThread() {
  return [
    ...manager,
    "const sessions = await tools.pi__things__workspace__workspaces({under:workspace, kind:'pi__sessions__session'});",
    "const title = 'Inventory inspection ' + (sessions.filter(s => s.name.startsWith('Inventory inspection')).length + 1);",
    "const {session} = await tools.pi__sessions__session__make({workspace, model, shared:true, name:title});",
    "console.log('created:', session);",
    "await tools.pi__agent_to_agent__messages__send({session, message:" + JSON.stringify(briefing) + "});",
    "console.log('brief sent:', session);",
  ].join("\n");
}

export function publish() {
  return [
    ...manager,
    "await tools.howaboua__feed__tools__feed({action:'post',scope:'project',text:'Workshop check-in: the inspection exercise is available. Review its evidence in the work thread.'});",
    "console.log('posted to Workshop');",
  ].join("\n");
}

export function recordDecision() {
  return [
    ...manager,
    "await tools.pi__markdown_documents__document__make({workspace, name:'Workshop · acceptance', markdown:'# Accepting inspections\\n\\nThe worker reports what it found. Check the original assignment and its inspection.json before accepting the result. A quiet terminal is not evidence.'});",
    "console.log('project note saved');",
  ].join("\n");
}

export function native(standalone = true) {
  return [
    "const board = await tools.howaboua__comms__settings__board({action:'post', channel:'inventory', text:'Verify how the sample counts inventory.'});",
    "if (!board.thread_id) throw Error('Missing Board thread');",
    "const review = await tools.pi__subagents__tools__spawn({name:'scout', context:'fresh', tools:['read','howaboua__comms__settings'], task:'Workshop scout: read inventory.mjs and reply on Board thread ' + board.thread_id, wait:true});",
    "if (review.text !== 'Scout checked inventory.mjs and replied on the Board.') throw Error(review.error || 'Check the scout before continuing.');",
    ...(standalone ? ["console.log('native verified');"] : []),
  ].join("\n");
}

export function dispatch(choice, pm) {
  const inbox = choice === "inbox";
  const target = { machine: choice === "second" || inbox ? "second" : "local",
    profile: "demo", name: "Inspection", goal: "Inspect this lab checkout.", constraints: "Private copy only",
    acceptance: "Named inventory", context: "Workshop", artifacts: "inspection.json", verification: "List entries" };
  return [
    "const target = " + JSON.stringify(target) + ";",
    "const {targets} = await tools.rex_workers__tools__discover({});",
    "if (!targets.some(t => t.machine === target.machine && t.profiles.includes(target.profile))) throw Error('Demo unavailable');",
    ...(pm ? [native(false), "target.context += ' Board: ' + board.thread_id;"] : []),
    "const task = await tools.rex_workers__tools__delegate(target);",
    inbox ? "console.log('inbox inspection:', task.id);" : "console.log('accepted:', task.id);",
  ].join("\n");
}

export function scout(thread) {
  return [
    "const source = await tools.read({path:'inventory.mjs'});",
    "if (!JSON.stringify(source).includes('return rows.length;')) throw Error('Workshop sample changed; please inspect it.');",
    "await tools.howaboua__comms__settings__board({action:'reply',thread:" + JSON.stringify(thread) + ",text:'Source check: inventory.mjs counts rows, not quantities. No edits.'});",
    "console.log('scout checked');",
  ].join("\n");
}

// Read only the fixed demo's artifact on this Mac, never a path from a report.
export function reviewer(id, thread) {
  const path = join(import.meta.dirname, "../.lab/second/tasks", id, "work/inspection.json");
  return [
    "const file = JSON.parse(await tools.read({path:" + JSON.stringify(path) + "}));",
    "if (typeof file.title !== 'string' || !file.title.trim() || !Array.isArray(file.files) || !file.files.includes('inventory.mjs')) throw Error('Invalid artifact');",
    "await tools.howaboua__comms__settings__board({action:'reply',thread:" + JSON.stringify(thread) + ",text:'Native review: inspection.json parses, has a title and includes inventory.mjs.'});",
    "console.log('artifact checked');",
  ].join("\n");
}

export function closeThread(task, session) {
  const thread = /Workshop Board: ([a-f0-9-]{36})/.exec(task.brief)?.[1];
  if (!session || !thread || !["completed","failed","cancelled"].includes(task.state) ||
      task.profile !== "demo" || task.machine !== "second" || !/^[a-f0-9-]{36}$/.test(task.id)) return;
  const check = "Workshop reviewer: inspect " + task.id + " for Board " + thread;
  return [
    "const id = " + JSON.stringify(task.id) + ";",
    "const task = await tools.rex_workers__tools__inspect({taskId:id});",
    "if (task.profile !== 'demo' || task.machine !== 'second') throw Error('Unexpected contractor');",
    "let outcome = 'Not verified: ' + task.state;",
    "if (task.state === 'completed') {",
    "  const review = await tools.pi__subagents__tools__spawn({name:'reviewer', context:'fresh', tools:['read','howaboua__comms__settings'], task:" + JSON.stringify(check) + ", wait:true});",
    "  outcome = review.text === 'Artifact checked.' ? 'Verified: inspection.json parses, has a title and includes inventory.mjs.' : 'Review failed. Do not accept.';",
    "}",
    "const message = 'Workshop result: ' + id + ' ' + outcome;",
    "await tools.howaboua__comms__settings__board({action:'reply',thread:" + JSON.stringify(thread) + ",text:message});",
    "await tools.pi__agent_to_agent__messages__send({session:" + JSON.stringify(session) + ",message});",
    "console.log('sent to PM', outcome);",
  ].join("\n");
}
