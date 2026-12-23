/** Remote providers require their own opt-in and are unavailable in the desktop profile. */
export function remotePolicy(environment: Partial<NodeJS.ProcessEnv> = process.env) {
  const desktop = environment.FINANCE_DESKTOP === "1" || Boolean(environment.FINANCE_DESKTOP_ORIGIN);
  return {
    pluggy: !desktop && environment.FINANCE_ENABLE_PLUGGY === "true",
    anthropic: !desktop && environment.FINANCE_ENABLE_ANTHROPIC === "true",
  };
}
