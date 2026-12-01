"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

function redactUrl(event: BeforeSendEvent) {
  const url = new URL(event.url);
  return { ...event, url: url.origin + url.pathname };
}

export function SiteAnalytics() {
  return <Analytics beforeSend={redactUrl} />;
}
