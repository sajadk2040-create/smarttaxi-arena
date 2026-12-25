import { useEffect, useRef } from 'react';

/** Runs `fn` now and then every `ms` milliseconds until the component unmounts. */
export function usePolling(fn: () => Promise<void> | void, ms: number) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (alive) await latest.current();
    };
    run();
    const timer = setInterval(run, ms);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ms]);
}
