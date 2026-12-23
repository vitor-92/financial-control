/**
 * Remote providers are unavailable in the desktop profile. On the web, configuring a credential
 * is the opt-in; `FINANCE_ENABLE_*=false` switches a provider off without deleting its key.
 */
export function remotePolicy(environment: Partial<NodeJS.ProcessEnv> = process.env) {
  const desktop = environment.FINANCE_DESKTOP === "1" || Boolean(environment.FINANCE_DESKTOP_ORIGIN);
  return {
    pluggy: !desktop && enabled(environment.FINANCE_ENABLE_PLUGGY, environment.PLUGGY_CLIENT_SECRET),
    anthropic: !desktop && enabled(environment.FINANCE_ENABLE_ANTHROPIC, environment.ANTHROPIC_API_KEY),
  };
}

function enabled(flag: string | undefined, credential: string | undefined) {
  return flag ? flag === "true" : Boolean(credential);
}
