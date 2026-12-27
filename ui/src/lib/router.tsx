import { useMemo, useSyncExternalStore, type ComponentProps } from "react";

/** The address lives after `#`, so the window needs no server and Back works. */
const subscribe = (notify: () => void) => {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
};
const current = () => window.location.hash.slice(1) || "/";

export function useLocation() {
  const address = useSyncExternalStore(subscribe, current);
  return useMemo(() => {
    const [path = "/", query = ""] = address.split("?");
    const params = new URLSearchParams(query);
    return { path, param: (name: string) => params.get(name) || undefined };
  }, [address]);
}

export function navigate(address: string) {
  window.location.hash = address;
}

export function Link({ href, ...props }: ComponentProps<"a"> & { href: string }) {
  return <a href={`#${href}`} {...props} />;
}
