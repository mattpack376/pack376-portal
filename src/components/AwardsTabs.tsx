import Link from "next/link";

/** Switches between the two Awards pages. */
export default function AwardsTabs({ current }: { current: "pending" | "scoutbook" }) {
  const tab = (key: typeof current, href: string, label: string) => (
    <Link
      href={href}
      role="tab"
      aria-selected={current === key}
      aria-current={current === key ? "page" : undefined}
      className={`btn btn-small ${current === key ? "btn-primary" : "btn-quiet"}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="segmented no-print awards-tabs" role="tablist" aria-label="Awards pages">
      {tab("pending", "/portal/awards", "Pending Awards")}
      {tab("scoutbook", "/portal/awards/scoutbook", "Scoutbook Plus Sync")}
    </div>
  );
}
