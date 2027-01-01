import { Args, Command, Flags } from "@oclif/core";
import { HOOK_EVENTS } from "@ynm/service/hook-intent";
import { runHook } from "../lib/hook.js";

export default class Hook extends Command {
  static override description =
    "Answer an agent client's hook: read its hook JSON on stdin, print the reply JSON on stdout (session-start, prompt, stop)";
  static override examples = [
    `echo '{"session_id":"abc","cwd":"."}' | <%= config.bin %> <%= command.id %> session-start`,
    `<%= config.bin %> <%= command.id %> session-start --namespace user/sam --namespace project/api=25% < /dev/null`,
    "<%= config.bin %> <%= command.id %> session-start --memory small < /dev/null",
    `echo '{"prompt":"remember I prefer tabs"}' | <%= config.bin %> <%= command.id %> prompt`,
    "<%= config.bin %> <%= command.id %> stop < /dev/null",
  ];
  static override args = {
    event: Args.string({ ignoreStdin: true, description: `Hook event: ${HOOK_EVENTS.join(", ")}` }),
  };
  static override flags = {
    namespace: Flags.string({
      multiple: true,
      description:
        "session-start only: load only these namespaces (repeatable), each as <namespace> or <namespace>=<percent>%",
    }),
    everywhere: Flags.boolean({
      description:
        "session-start only: load from every namespace, not only your own and the project's",
      exclusive: ["namespace"],
    }),
    memory: Flags.string({
      description:
        "session-start only: block size, small (3000 characters), medium (6000) or large (10000); else AGENT_MEMORY_SIZE, else config context.size",
    }),
    cwd: Flags.string({
      description: "Run as if from this directory (default: the hook's cwd, then the process cwd)",
      helpGroup: "GLOBAL",
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Hook);
    await runHook(args.event, {
      cwd: flags.cwd,
      namespace: flags.namespace,
      size: flags.memory,
      everywhere: flags.everywhere,
    });
  }

  /** A hook never fails the session: even a flag oclif rejects ends as `{}`, exit 0. */
  protected override async catch(err: Error): Promise<unknown> {
    process.stderr.write(`ynm hook: ${err.message}\n`);
    process.stdout.write("{}\n");
    return undefined;
  }
}
