import { spawn } from "node:child_process";
import { Args, Flags } from "@oclif/core";
import {
  applyChanges,
  type Change,
  CLIENT_ADAPTERS,
  changeIsNoop,
  clientAdapter,
  clientReports,
  ensureLocalToken,
  formatClientReport,
  loadConfig,
  planLines,
  projectClients,
  settingsVariables,
  ynmHome,
} from "@ynm/service";
import { traceEnv } from "@ynm/telemetry";
import { YnmCommand } from "../lib/base.js";

function isLoopbackUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
  } catch {
    return false;
  }
}

function run(argv: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const [cmd, ...args] = argv;
    // The client's CLI joins the command's trace when telemetry is on.
    const child = spawn(cmd as string, args, { stdio: "inherit", env: traceEnv(process.env) });
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${argv.join(" ")} exited ${code}`))
    );
    child.on("error", reject);
  });
}

export default class Client extends YnmCommand {
  static override description =
    "Install or inspect ynm in an agent client (claude-code, copilot-cli, opencode, pi, ynh)";
  static override examples = [
    "<%= config.bin %> <%= command.id %> install claude-code",
    "<%= config.bin %> <%= command.id %> install claude-code --scope user",
    "<%= config.bin %> <%= command.id %> install claude-code --no-hooks",
    "<%= config.bin %> <%= command.id %> install copilot-cli --http https://memory.example.com/mcp --token $TOKEN",
    "<%= config.bin %> <%= command.id %> install opencode",
    "<%= config.bin %> <%= command.id %> install pi --scope user",
    "<%= config.bin %> <%= command.id %> install ynh",
    "<%= config.bin %> <%= command.id %> install claude-code --save-namespace project/api --load-namespace project/api --load-namespace @me=20%",
    "<%= config.bin %> <%= command.id %> status",
  ];
  static override args = {
    action: Args.string({
      ignoreStdin: true,
      required: true,
      options: ["install", "status", "plan"],
      description: "install, plan or status",
    }),
    name: Args.string({
      ignoreStdin: true,
      description:
        "Client name; omitted: ynh in a harness directory, else every client this project uses",
      options: CLIENT_ADAPTERS.map((c) => c.name),
    }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    scope: Flags.string({
      description: "Install scope",
      options: ["project", "user"],
      default: "project",
    }),
    http: Flags.string({ description: "Use a hosted server at this URL instead of stdio" }),
    token: Flags.string({
      description:
        "Bearer token for --http (a loopback URL reads the local token by itself, with --scope user only)",
    }),
    yes: Flags.boolean({
      description:
        "Run command changes: without it, install prints the command for you to run; with it, the command runs",
      default: false,
    }),
    "save-namespace": Flags.string({
      description:
        "Set YNM_NAMESPACE for this client's sessions: where a note with no namespace is saved (claude-code, ynh)",
    }),
    "load-namespace": Flags.string({
      multiple: true,
      description:
        "Set YNM_CONTEXT_NAMESPACES for this client's sessions (repeatable): what loads when no namespace is named (claude-code, ynh)",
    }),
    hooks: Flags.boolean({
      description: "Install the client's agent hooks (--no-hooks skips them)",
      default: true,
      allowNo: true,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Client);
    const cwd = flags.cwd ?? process.cwd();
    const home = ynmHome();
    void loadConfig({ home });
    if (args.action === "status") {
      const reports = await clientReports({ cwd, home: process.env.HOME ?? home });
      this.emit(flags.json, reports, () => reports.map(formatClientReport).join("\n"));
      return;
    }
    const userHome = process.env.HOME ?? home;
    const names = args.name ? [args.name] : await this.inferClients(cwd, userHome);
    // A loopback server needs the local token, which ynm already holds: no copying (ADR-017).
    // The token lands in the client's config, so a project-scope file in the work tree, which can
    // be committed and read by every collaborator, never gets it: use --scope user, or --token.
    const readsLocalToken = !flags.token && flags.http && isLoopbackUrl(flags.http);
    if (readsLocalToken && flags.scope === "project")
      this.error(
        "a loopback --http install writes the local token into the client's config, and --scope project puts that in a file in your work tree. Use --scope user, or pass --token yourself.",
        { exit: 1 }
      );
    const bearer = flags.token ?? (readsLocalToken ? ensureLocalToken(home).token : undefined);
    const transport = flags.http
      ? { kind: "http" as const, url: flags.http, bearer }
      : { kind: "stdio" as const, command: "ynm", args: ["serve"] };
    const settings = {
      saveNamespace: flags["save-namespace"],
      loadNamespaces: flags["load-namespace"],
    };
    // Checked before anything is written: a setting is never quietly dropped.
    if (Object.keys(settingsVariables(settings)).length)
      for (const name of names)
        if (!clientAdapter(name).writesSettings)
          this.error(
            `ynm cannot write session settings for ${name}; set YNM_NAMESPACE and YNM_CONTEXT_NAMESPACES in the environment its sessions start in`,
            { exit: 2 }
          );
    const results: Array<{ client: string; plan: Change[]; done: string[]; inPlace: string[] }> =
      [];
    for (const name of names) {
      const adapter = clientAdapter(name);
      // A change that would leave its file as it is (already installed) is not shown or applied.
      const plan = (
        await adapter.plan({
          cwd,
          home: userHome,
          scope: flags.scope as "project" | "user",
          transport,
          hooks: flags.hooks,
          settings,
        })
      ).filter((c) => !changeIsNoop(c));
      const done =
        args.action === "plan"
          ? []
          : await applyChanges(plan, { runCommand: flags.yes ? run : undefined });
      // Nothing to change: say what was checked and where it was found, not just "nothing to do".
      const status = plan.length ? undefined : await adapter.status({ cwd, home: userHome });
      const inPlace = status
        ? [
            `already in place, nothing changed:`,
            ...(status.checked ?? [status.detail]).map((l) => `  ${l}`),
          ]
        : [];
      results.push({ client: adapter.name, plan, done, inPlace });
    }
    const heading = (client: string) => (names.length > 1 || !args.name ? [`${client}:`] : []);
    if (args.action === "plan") {
      this.emit(flags.json, names.length === 1 ? results[0]?.plan : results, () =>
        results
          .flatMap((r) => [
            ...heading(r.client),
            ...r.plan.flatMap(planLines),
            ...(r.plan.length ? [] : r.inPlace),
          ])
          .join("\n")
      );
      return;
    }
    this.emit(
      flags.json,
      names.length === 1 ? { client: results[0]?.client, done: results[0]?.done } : results,
      () =>
        results
          .flatMap((r) => [...heading(r.client), ...(r.done.length ? r.done : r.inPlace)])
          .join("\n")
    );
  }

  /**
   * No client named: a ynh harness directory means ynh; otherwise every client this project
   * already uses (its own config files), the same rule `ynm init` follows.
   */
  private async inferClients(cwd: string, home: string): Promise<string[]> {
    const used = await projectClients(cwd, home);
    if (!used.length)
      this.error(
        `no agent client is configured in ${cwd}; name one: ynm client install <${CLIENT_ADAPTERS.map((c) => c.name).join("|")}>`,
        { exit: 2 }
      );
    return used;
  }
}
