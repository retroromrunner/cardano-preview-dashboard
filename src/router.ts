import { useEffect, useState } from 'react';

/**
 * Tiny hash router. Routes look like:
 *   #/                      home dashboard
 *   #/block/<hash|height>   block detail
 *   #/tx/<hash>             transaction detail
 *   #/address/<addr_test1…> address detail
 *   #/stake/<stake_test1…>  stake account detail
 *   #/pool/<pool1…>         stake pool detail
 *   #/pools                 stake pool leaderboard
 *   #/asset/<unit>          native asset detail
 *   #/epoch/<n>             epoch detail
 * Hash routing keeps deep links working on Netlify with no rewrites.
 */
export interface Route {
  name: string;
  param: string | null;
}

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, '');
  if (!clean) return { name: 'home', param: null };
  const [name, ...rest] = clean.split('/');
  return { name, param: rest.length ? decodeURIComponent(rest.join('/')) : null };
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith('/') ? path : `/${path}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseHash(window.location.hash),
  );
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

/** 1s ticking clock for relative times. */
export function useNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return nowMs;
}
