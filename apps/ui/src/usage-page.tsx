import {
  BACKGROUND_SHARE,
  DAILY_LIMITS,
  MONTHLY_LIMITS,
  STORAGE_LIMIT,
  dailyPeriod,
  estimateStorage,
  forecast,
  monthlyPeriod,
  usageLevel,
  type Period,
} from "@vlm/core";
import { useEffect, useMemo, useState } from "react";
import { useLibrary, useWholeLibrary } from "./library-index.ts";
import { openLink } from "./platform.ts";
import { formatBytes, formatMoment, formatNumber, formatUntil } from "./text.ts";
import { usageMeter, useUsage } from "./usage-meter.ts";

/** Now, again every minute. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const percent = (share: number) =>
  share > 0 && share < 0.01 ? "under 1%" : `${Math.floor(share * 100)}%`;

const LEVEL_TEXT = { ok: null, high: "Getting high", critical: "Nearly used up" };

function Limit({
  name,
  used,
  limit,
  format,
  period,
  now,
}: {
  name: string;
  used: number;
  limit: number;
  format: (value: number) => string;
  /** Without one, the limit never resets. */
  period?: Period;
  now: Date;
}) {
  const share = used / limit;
  const level = usageLevel(share);
  const expected = period && forecast(used, period, now);
  const describeForecast = (expectedShare: number) => {
    if (expectedShare <= 1) return `At this pace, ${percent(expectedShare)} by the reset.`;
    const { start } = period!;
    const fullAt = start.getTime() + (now.getTime() - start.getTime()) / share;
    return `At this pace, used up ${formatMoment(new Date(fullAt), now)}.`;
  };
  const warning = share >= 1 ? "Used up" : LEVEL_TEXT[level];
  return (
    <section className="limit">
      <h3>{name}</h3>
      <strong>{percent(share)}</strong>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.round(share * 100))}
        aria-valuetext={`${percent(share)} used`}
        className={`bar ${level}`}
      >
        <div style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p>
        {warning && <span className={`warning ${level}`}>⚠ {warning}. </span>}
        {format(used)} of {format(limit)}.{" "}
        {used > 0 && share < 1 && expected != null && `${describeForecast(expected / limit)} `}
        {!period && "Falls only when something is deleted."}
      </p>
    </section>
  );
}

const consoleAddress = () =>
  `https://console.firebase.google.com/project/${__FIREBASE_CONFIG__?.projectId ?? "_"}/firestore/databases/-default-/usage`;

export function UsagePage() {
  const { today, month } = useUsage();
  const { titles, files } = useWholeLibrary();
  const now = useNow();
  useEffect(() => usageMeter.watchMonth(), []);
  const storage = useMemo(() => estimateStorage(titles.values(), files.values()), [titles, files]);
  const daily = dailyPeriod(now);
  const monthly = monthlyPeriod(now);
  const reset = ({ end }: Period) => `Resets ${formatMoment(end, now)}, ${formatUntil(end, now)}`;
  const shared = { now };

  return (
    <>
      <h1>Usage</h1>
      <p>
        How much of Firebase’s free limits your apps have used. These are estimates: each app counts
        its own use and shares it every few minutes. Going over a limit costs nothing; the database
        then waits for the reset, and you see the copy saved on this device.
      </p>
      <h2>Today</h2>
      <p>
        {reset(daily)}. Scans and identification pause at {percent(BACKGROUND_SHARE)}, so that
        everything else keeps working.
      </p>
      <div className="limits">
        <Limit
          {...shared}
          name="Database reads"
          used={today.reads}
          limit={DAILY_LIMITS.reads}
          format={formatNumber}
          period={daily}
        />
        <Limit
          {...shared}
          name="Database writes"
          used={today.writes}
          limit={DAILY_LIMITS.writes}
          format={formatNumber}
          period={daily}
        />
        <Limit
          {...shared}
          name="Database deletes"
          used={today.deletes}
          limit={DAILY_LIMITS.deletes}
          format={formatNumber}
          period={daily}
        />
      </div>
      <h2>This month</h2>
      <p>
        {reset(monthly)}. Scans and identification also pause at {percent(BACKGROUND_SHARE)} of the
        database downloads.
      </p>
      <div className="limits">
        <Limit
          {...shared}
          name="Database downloads"
          used={month.downloadedBytes}
          limit={MONTHLY_LIMITS.downloadedBytes}
          format={formatBytes}
          period={monthly}
        />
        <Limit
          {...shared}
          name="Website traffic"
          used={month.siteBytes}
          limit={MONTHLY_LIMITS.siteBytes}
          format={(bytes) => formatBytes(bytes, 1000)}
          period={monthly}
        />
      </div>
      <h2>In total</h2>
      <div className="limits">
        <Limit
          {...shared}
          name="Database storage"
          used={storage}
          limit={STORAGE_LIMIT}
          format={formatBytes}
        />
      </div>
      <h2>Google’s own figures</h2>
      <p>
        The app cannot read them on the free plan, but you can. Browsing your data in the Firebase
        console also uses reads, which are not counted here.
      </p>
      <button onClick={() => void openLink(consoleAddress())}>Open the Firebase console</button>
    </>
  );
}

const KINDS = ["reads", "writes", "deletes"] as const;

/** Shown on every page once a daily limit is used up. */
export function LimitNotice() {
  const { today } = useUsage();
  const { problem } = useLibrary();
  const now = useNow();
  const full = KINDS.filter((kind) => today[kind] >= DAILY_LIMITS[kind]);
  if (full.length === 0 && problem !== "limit") return null;
  const which = full.length > 0 ? `for database ${full.join(" and ")} ` : "";
  return (
    <p className="notice" role="alert">
      Today’s free Firebase limit {which}is used up. It resets{" "}
      {formatMoment(dailyPeriod(now).end, now)}. Until then you see the copy saved on this device,
      and changes are sent after the reset. <a href="#/usage">Usage</a>
    </p>
  );
}
