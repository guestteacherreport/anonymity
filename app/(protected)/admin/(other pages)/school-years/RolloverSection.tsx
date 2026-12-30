"use client";

import { useState } from "react";
import type { RolloverPreview, RolloverRecord, RolloverSummary, SchoolYearRecord } from "@/lib/schoolYearRecords";

// Annual rollover: choose the new year, preview, type it to confirm, see the
// result. The database does the move in one transaction and rechecks the
// figures shown here, so a repeated or out-of-date request is refused.

const card = "rounded-xl border border-black/10 bg-white p-5 sm:p-6";
const input = "rounded-lg border border-[#D9DEE7] bg-white px-3 py-2 font-inter text-sm text-[#30343B] outline-none focus:border-[#0171F9]";
const primary = "rounded-lg bg-[#0171F9] px-4 py-2 font-inter text-sm font-semibold text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "rounded-lg border border-[#D9DEE7] px-4 py-2 font-inter text-sm font-semibold text-[#30343B] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";
const muted = "font-inter text-sm text-[#6B7280]";
const warning = "rounded-lg bg-[#FFF7ED] px-3 py-2 font-inter text-sm text-[#9A3412]";

const label = (start: number) => `${start}-${start + 1}`;
const count = (n: number) => n.toLocaleString("en-US");

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(
      data.message || "The request could not be confirmed. Reload this page to see which school year is current."
    );
  }
  return data;
}

export default function RolloverSection({
  current,
  years,
  rollovers,
  ready,
  onDone,
}: {
  current: SchoolYearRecord;
  years: SchoolYearRecord[];
  rollovers: RolloverRecord[];
  ready: boolean;
  onDone: () => Promise<void>;
}) {
  // Only the year straight after the current one can be rolled into.
  const next = years.find((y) => y.start_year === current.start_year + 1) ?? null;
  const [backup, setBackup] = useState(false);
  const [preview, setPreview] = useState<RolloverPreview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<RolloverSummary | null>(null);

  const target = next ? String(next.start_year) : "";

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    setSummary(null);
    setPreview(null);
    setConfirmation("");
    setBackup(false);
    try {
      setPreview((await call(`/api/admin/school-years/rollover?toYear=${target}`)).preview);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  const runRollover = async () => {
    if (!preview || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await call("/api/admin/school-years/rollover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromYear: preview.from_start_year,
          toYear: preview.to_start_year,
          confirmation,
          expectedSchools: preview.schools,
          expectedTeachers: preview.teachers,
          backupConfirmed: backup,
        }),
      });
      setSummary(data.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
    // Success or not, the figures are used up: show what the database says now.
    setPreview(null);
    setConfirmation("");
    await onDone();
    setBusy(false);
  };

  return (
    <section className={card} aria-labelledby="rollover-title">
      <h2 id="rollover-title" className="font-outfit text-lg font-semibold text-[#121212]">Rollover</h2>
      <p className={`mt-1 ${muted}`}>
        Moves every school to a new current year in one step. Teachers, inactive ones included, carry forward to their
        current school. Past years keep their reviews, ratings and teachers. If anything fails, nothing changes.
      </p>

      {summary && (
        <div role="status" className="mt-3 rounded-lg bg-[#E6FBF0] px-3 py-2 font-inter text-sm text-[#166534]">
          {label(summary.to_start_year)} is now the current school year (was {label(summary.from_start_year)}).{" "}
          {count(summary.schools)} schools and {count(summary.teachers)} teachers moved, {count(summary.inactive_teachers)} of
          them inactive. Recorded {new Date(summary.performed_at).toLocaleString("en-US")}.
        </div>
      )}
      {error && <p role="alert" className="mt-3 font-inter text-sm text-[#E53E3E]">{error}</p>}

      {!next ? (
        <p className={`mt-3 ${muted}`}>Add {label(current.start_year + 1)} under Years first.</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className={muted}>New current year: <span className="font-semibold text-[#121212]">{next.label}</span></p>
          <button type="button" onClick={runPreview} disabled={busy || !target} className={secondary}>
            {busy && !preview ? "Working..." : "Preview rollover"}
          </button>
        </div>
      )}

      {preview && preview.problem && (
        <p role="alert" className={`mt-4 ${warning}`}>
          {preview.problem === "not_set_up"
            ? "School years aren't set up yet."
            : "That year can't be rolled into. Reload this page and choose a later year."}
        </p>
      )}

      {preview && !preview.problem && preview.from_start_year !== null && (
        <div className="mt-5 max-w-lg">
          <p className="font-inter text-sm font-semibold text-[#121212]">
            {label(preview.from_start_year)} → {label(preview.to_start_year)}
          </p>
          <dl className="mt-2 divide-y divide-black/5">
            {(
              [
                ["Schools moving", preview.schools],
                ["Teachers carried forward", preview.teachers],
                ["of which inactive", preview.inactive_teachers],
                ["Teachers with no school (not carried)", preview.teachers_without_school],
                [`Reports already dated in ${label(preview.to_start_year)}`, preview.reports_in_new_year],
                ["of which name a teacher but are not linked (link them in Reports)", preview.unlinked_reports_in_new_year],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className="flex justify-between gap-4 py-2 font-inter text-sm">
                <dt className="text-[#6B7280]">{name}</dt>
                <dd className="font-semibold text-[#121212]">{count(value)}</dd>
              </div>
            ))}
          </dl>
          {!ready && <p className={`mt-3 ${warning}`}>The rollover hasn&apos;t been switched on for this site yet.</p>}
          <label className="mt-4 flex flex-col gap-1 font-inter text-sm text-[#30343B]">
            Type {label(preview.to_start_year)}{" "}to confirm. This can&apos;t be undone from this page.
            <input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} disabled={busy} maxLength={9} className={`w-48 ${input}`} />
          </label>
          <label className="mt-3 flex items-start gap-2 font-inter text-sm text-[#30343B]">
            <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} disabled={busy} className="mt-1" />
            I have confirmed that a current database backup or recovery point exists.
          </label>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={runRollover} disabled={busy || !ready || !backup || confirmation.trim() !== label(preview.to_start_year)} className={primary}>
              {busy ? "Rolling over... don't close this page" : "Roll over"}
            </button>
            <button type="button" onClick={() => setPreview(null)} disabled={busy} className={secondary}>Cancel</button>
          </div>
        </div>
      )}

      {rollovers.length > 0 && (
        <div className="mt-6">
          <h3 className="font-inter text-sm font-semibold text-[#121212]">Past rollovers</h3>
          <ul className="mt-1 divide-y divide-black/5">
            {rollovers.map((r) => (
              <li key={r.to_label} className={`py-2 ${muted}`}>
                {r.from_label} → {r.to_label} · {new Date(r.performed_at).toLocaleString("en-US")} ·{" "}
                {count(r.schools_count)} schools, {count(r.teachers_count)} teachers ({count(r.inactive_teachers_count)} inactive)
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
