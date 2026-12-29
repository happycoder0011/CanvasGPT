import React from 'react';
import { fetchCloudStatus } from '@/lib/cloud/api';

/** Injects Cloudflare Web Analytics when the public token is available from /api/auth/me. */
export function CfWebAnalytics() {
  const [token, setToken] = React.useState<string | null>(null);

  React.useEffect(() => {
    void fetchCloudStatus().then((s) => {
      if (s.cfWebAnalyticsToken) setToken(s.cfWebAnalyticsToken);
    });
  }, []);

  React.useEffect(() => {
    if (!token) return;
    const id = `cf-beacon-${token}`;
    if (document.getElementById(id)) return;
    const s = document.createElement('script');
    s.id = id;
    s.defer = true;
    s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    s.setAttribute('data-cf-beacon', JSON.stringify({ token }));
    document.head.appendChild(s);
    return () => { s.remove(); };
  }, [token]);

  return null;
}