import { invoke } from "@tauri-apps/api/core";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { Screens, Shell } from "./types";

type Args = Record<string, unknown>;

/** One command on the Rust side (`crates/app/src/api.rs`) answers everything. */
export const call = <T>(name: string, args: Args = {}) => invoke<T>("call", { name, args });

export const errorText = (error: unknown) => (typeof error === "string" ? error : error instanceof Error ? error.message : "Erro inesperado");

// ---- what every screen depends on: which accounts are shown, and when something changed

const SCOPE = "scope";
let session = { version: 0, scope: localStorage.getItem(SCOPE) ?? "all" };
const listeners = new Set<() => void>();

function update(next: Partial<typeof session>) {
  session = { ...session, version: session.version + 1, ...next };
  for (const notify of listeners) notify();
}

/** Asks the visible screens to load again. */
export const refresh = () => update({});

export function setScope(scope: string) {
  localStorage.setItem(SCOPE, scope);
  update({ scope });
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

// Claude may have changed something through MCP, or the day may have turned.
window.addEventListener("focus", refresh);

/**
 * Data of a screen: `null` on the first load only; afterwards the previous data stays until the
 * new one arrives. A failure goes to the error boundary around the page.
 */
export function useScreen<K extends keyof Screens>(name: K, args: Args = {}): Screens[K] | null {
  const { version, scope } = useSyncExternalStore(subscribe, () => session);
  const request = JSON.stringify({ scope, ...args });
  const [state, setState] = useState<{ data: Screens[K] | null; error?: string }>({ data: null });
  useEffect(() => {
    let wanted = true;
    call<Screens[K]>(name, JSON.parse(request) as Args).then(
      (data) => wanted && setState({ data }),
      (error) => wanted && setState({ data: null, error: errorText(error) }),
    );
    return () => {
      wanted = false;
    };
  }, [name, request, version]);
  if (state.error) throw new Error(state.error);
  return state.data;
}

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell fora da janela principal");
  return shell;
}
