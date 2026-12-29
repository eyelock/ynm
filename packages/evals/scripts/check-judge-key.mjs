// `make freeze`'s key check. It loads the env files as the model-backed evals do
// (src/tier2/support.ts): ./.env, then ~/.ynm/env, neither overriding a variable already set, even
// to an empty value. A shell test disagreed with that and passed runs whose judge was left out.
import { loadEnvFile, ynmHome } from "@ynm/service";

loadEnvFile(process.cwd(), process.env, ".env");
loadEnvFile(ynmHome(), process.env);

if (!process.env.TYPESAFE_API_KEY) {
  const why = process.env.TYPESAFE_API_KEY === "" ? "set but empty" : "not set";
  console.error(
    `freeze: TYPESAFE_API_KEY is ${why} (environment, then ./.env, then ~/.ynm/env; an empty value hides a later one, so unset it or remove the line); tier 2 would skip`
  );
  process.exit(1);
}
