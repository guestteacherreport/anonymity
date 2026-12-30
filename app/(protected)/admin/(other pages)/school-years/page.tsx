"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { formatDateOnlyMDY } from "@/lib/dateOnly";
import { parseSchoolYearStart, type AddYearPreview, type SchoolYearsOverview, type SetupPreview } from "@/lib/schoolYearRecords";
import type { SetupReadiness } from "@/lib/schoolYearReadiness";
import RolloverSection from "./RolloverSection";

// The client-approved first current year; the admin can change it before set-up.
const DEFAULT_SETUP_YEAR = 2026;

const card = "rounded-xl border border-black/10 bg-white p-5 sm:p-6";
const input = "rounded-lg border border-[#D9DEE7] bg-white px-3 py-2 font-inter text-sm text-[#30343B] outline-none focus:border-[#0171F9]";
const primary = "rounded-lg bg-[#0171F9] px-4 py-2 font-inter text-sm font-semibold text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";
const secondary = "rounded-lg border border-[#D9DEE7] px-4 py-2 font-inter text-sm font-semibold text-[#30343B] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";
const heading = "font-outfit text-lg font-semibold text-[#121212]";
const muted = "font-inter text-sm text-[#6B7280]";
const th = "px-5 py-3 font-inter text-xs font-semibold uppercase tracking-wide text-[#737786]";
const td = "px-5 py-3 font-inter text-sm text-[#30343B]";

const count = (n: number) => n.toLocaleString("en-US");
const yearLabel = (start: number) => `${start}-${start + 1}`;

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "The request failed.");
  return data;
}

const post = (url: string, body: unknown) =>
  call(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const errorText = (error: unknown) => (error instanceof Error ? error.message : "The request failed.");

function Figures({ items }: { items: [string, number][] }) {
  return (
    <dl className="divide-y divide-black/5">
      {items.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-2 font-inter text-sm">
          <dt className="text-[#6B7280]">{label}</dt>
          <dd className="font-semibold text-[#121212]">{count(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function PreviewFigures({ preview }: { preview: SetupPreview }) {
  const { teachers, reports } = preview;
  const year = yearLabel(preview.start_year);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <h3 className="font-inter text-sm font-semibold text-[#121212]">Schools and teachers</h3>
        <Figures
          items={[
            ["Schools (no records are written per school)", preview.schools],
            [`Teachers recorded for ${year}`, teachers.with_school],
            ["of which inactive", teachers.inactive],
            ["Teachers with no school (not recorded)", teachers.without_school],
            ["All teacher records", teachers.total],
          ]}
        />
      </div>
      <div>
        <h3 className="font-inter text-sm font-semibold text-[#121212]">Existing reports, by Date of Assignment</h3>
        <Figures
          items={[
            [`Assigned to ${year}`, reports.selected_year],
            ["Assigned to other configured years", reports.other_years],
            ["Not assigned: year not configured", reports.outside_years],
            ["Not assigned: missing or invalid date", reports.invalid_date],
            ["All reports", reports.total],
            ["Feedback-only reports (included above)", reports.feedback_only],
            ["Reports not linked to a teacher record (included above)", reports.without_teacher],
          ]}
        />
      </div>
    </div>
  );
}

export default function SchoolYearsPage() {
  const [overview, setOverview] = useState<(SchoolYearsOverview & { readiness: SetupReadiness }) | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [newYear, setNewYear] = useState("");
  const [adding, setAdding] = useState(false);
  const [yearPreview, setYearPreview] = useState<AddYearPreview | null>(null);
  const [yearConfirmation, setYearConfirmation] = useState("");

  const [setupYear, setSetupYear] = useState(String(DEFAULT_SETUP_YEAR));
  const [preview, setPreview] = useState<SetupPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [running, setRunning] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [backup, setBackup] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const [removeConfirmation, setRemoveConfirmation] = useState("");
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setOverview(await call("/api/admin/school-years"));
      setLoadError(null);
    } catch (error) {
      setOverview(null);
      setLoadError(errorText(error));
    }
  }, []);

  useEffect(() => {
    // State is only set after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Step 1: show what adding the year would do. Nothing is written.
  const reviewYear = async (event: React.FormEvent) => {
    event.preventDefault();
    if (parseSchoolYearStart(newYear) === null) {
      toast.error("Enter a school year like 2027-2028");
      return;
    }
    setAdding(true);
    try {
      const data = await call(`/api/admin/school-years/preview?startYear=${encodeURIComponent(newYear.trim())}`);
      setYearConfirmation("");
      setYearPreview(data.preview);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setAdding(false);
    }
  };

  // Step 2: confirmed.
  const addYear = async () => {
    if (!yearPreview || adding) return;
    setAdding(true);
    try {
      const { year } = await post("/api/admin/school-years", {
        startYear: yearPreview.start_year,
        confirmation: yearConfirmation,
        expectedReports: yearPreview.assignable,
      });
      toast.success(`Added ${yearLabel(year.start_year)}. Reports assigned: ${count(year.reports_assigned)}.`);
      setNewYear("");
      // A new year changes which reports a setup preview would count.
      setPreview(null);
    } catch (error) {
      toast.error(errorText(error));
    }
    await load();
    setYearPreview(null);
    setAdding(false);
  };

  // Only an unused year can be removed; the server refuses any other.
  const removeYear = async () => {
    if (removing === null || removeBusy) return;
    setRemoveBusy(true);
    try {
      await call("/api/admin/school-years", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startYear: removing, confirmation: removeConfirmation }),
      });
      toast.success(`Removed ${yearLabel(removing)}.`);
      setPreview(null);
    } catch (error) {
      toast.error(errorText(error));
    }
    await load();
    setRemoving(null);
    setRemoveConfirmation("");
    setRemoveBusy(false);
  };

  const runPreview = async (event: React.FormEvent) => {
    event.preventDefault();
    setSetupError(null);
    setPreview(null);
    setPreviewing(true);
    try {
      const data = await call(`/api/admin/school-years/setup?startYear=${encodeURIComponent(setupYear.trim())}`);
      setPreview(data.preview);
    } catch (error) {
      setSetupError(errorText(error));
    } finally {
      setPreviewing(false);
    }
  };

  const runSetup = async () => {
    if (!preview || running) return;
    setRunning(true);
    setSetupError(null);
    try {
      await post("/api/admin/school-years/setup", { startYear: preview.start_year, confirmation, backupConfirmed: backup });
      toast.success("School years are set up.");
      setPreview(null);
    } catch (error) {
      setSetupError(errorText(error));
    }
    // Success or not, show what the database now says.
    await load();
    setConfirming(false);
    setConfirmation("");
    setBackup(false);
    setRunning(false);
  };

  const setup = overview?.setup ?? null;
  const current = overview?.years.find((y) => y.is_current) ?? null;
  const setupLabel = overview?.years.find((y) => y.id === setup?.to_year_id)?.label;
  const calendarStart = new Date().getMonth() >= 7 ? new Date().getFullYear() : new Date().getFullYear() - 1;

  return (
    <main className="flex-1 overflow-y-auto p-6 lg:p-8">
      <div className="mb-7">
        <h1 className="font-outfit text-2xl font-semibold leading-8 text-[#121212] sm:text-3xl">School Years</h1>
        <p className={`mt-1 ${muted}`}>A school year runs from August 1 to July 31.</p>
      </div>

      {loadError ? (
        <div role="alert" className={card}>
          <p className="font-inter text-sm text-[#E53E3E]">{loadError}</p>
          <button type="button" onClick={load} className={`mt-3 ${secondary}`}>Try again</button>
        </div>
      ) : overview === null ? (
        <div role="status" className="flex min-h-64 items-center justify-center rounded-xl bg-white">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#E5E7EB] border-t-[#0171F9]" />
          <span className="sr-only">Loading school years...</span>
        </div>
      ) : !overview.migrationReady ? (
        <div className={card}>
          <p className={muted}>School years aren&apos;t available yet: the database update for this feature hasn&apos;t been applied.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <section className={card} aria-labelledby="status-title">
            <h2 id="status-title" className={heading}>Setup status</h2>
            {setup ? (
              <>
                <p className={`mt-1 ${muted}`}>
                  Set up on {new Date(setup.performed_at).toLocaleString("en-US")}
                  {setupLabel ? ` with ${setupLabel} as the first current year` : ""}.
                </p>
                <div className="mt-3 max-w-md">
                  <Figures
                    items={[
                      ["Schools", setup.schools_count],
                      ["Teachers recorded", setup.teachers_count],
                      ["of which inactive", setup.inactive_teachers_count],
                      ["Reports assigned to a year", setup.reports_assigned_count],
                      ["Reports not assigned", setup.reports_unassigned_count],
                    ]}
                  />
                </div>
              </>
            ) : (
              <p className={`mt-1 ${muted}`}>Not set up yet. There is no current school year.</p>
            )}
            <p className={`mt-3 ${muted}`}>
              {current
                ? `${current.label} is the current year. It is changed only by the rollover below.`
                : "The current year is chosen during the one-time setup below."}
            </p>
          </section>

          <section className="overflow-hidden rounded-xl border border-black/10 bg-white" aria-labelledby="years-title">
            <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
              <div>
                <h2 id="years-title" className={heading}>Years</h2>
                <p className={`mt-1 ${muted}`}>
                  Configured: added to the list. Initialized: teacher records have been created for it.
                </p>
              </div>
              <form onSubmit={reviewYear} className="flex items-end gap-2">
                <label className="flex flex-col gap-1 font-inter text-xs text-[#6B7280]">
                  Add a school year
                  <input value={newYear} onChange={(e) => setNewYear(e.target.value)} placeholder="2027-2028" maxLength={9} className={`w-36 ${input}`} />
                </label>
                <button type="submit" disabled={adding || newYear.trim() === ""} className={primary}>
                  {adding ? "Checking..." : "Review and add"}
                </button>
              </form>
            </div>
            {overview.years.length === 0 ? (
              <p className={`border-t border-black/10 p-6 ${muted}`}>No school years configured.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left">
                  <thead className="border-y border-black/10 bg-[#FAFCFE]">
                    <tr>
                      <th className={th}>School year</th>
                      <th className={th}>Starts</th>
                      <th className={th}>Ends</th>
                      <th className={th}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.years.map((year) => (
                      <tr key={year.id} className="border-b border-black/5 last:border-0">
                        <td className={`${td} font-semibold`}>{year.label}</td>
                        <td className={td}>{formatDateOnlyMDY(year.start_date)}</td>
                        <td className={td}>{formatDateOnlyMDY(year.end_date)}</td>
                        <td className={td}>
                          {year.is_current && (
                            <span className="mr-2 rounded-full bg-[#EDF5FF] px-3 py-1 text-xs font-semibold text-[#0171F9]">Current</span>
                          )}
                          <span className="rounded-full bg-[#F3F4F7] px-3 py-1 text-xs font-medium text-[#5F6673]">
                            {year.initialized ? "Initialized" : "Configured"}
                          </span>
                          {!year.is_current && !year.initialized && (
                            <button type="button" onClick={() => { setRemoving(year.start_year); setRemoveConfirmation(""); }} className="ml-3 cursor-pointer text-xs font-semibold text-[#E53E3E]">
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {current && (
            <RolloverSection
              current={current}
              years={overview.years}
              rollovers={overview.rollovers}
              ready={overview.readiness.ready}
              onDone={load}
            />
          )}

          {!setup && !current && (
            <section className={card} aria-labelledby="setup-title">
              <h2 id="setup-title" className={heading}>Initial setup</h2>
              <p className={`mt-1 ${muted}`}>
                Runs once. It makes the chosen year current, records every teacher with a school (active and inactive)
                for that year, and assigns existing reports to years by their Date of Assignment. The year before is added
                too, so late reviews for it can be filed. The preview changes nothing.
              </p>
              {!overview.readiness.ready && (
                <p role="status" className="mt-3 rounded-lg bg-[#FFF7ED] px-3 py-2 font-inter text-sm text-[#9A3412]">
                  Setup isn&apos;t available yet.
                  {overview.readiness.missing.length > 0
                    ? ` Still to be released: ${overview.readiness.missing.join(", ").toLowerCase()}.`
                    : " It has not been switched on for this site."}{" "}
                  You can still preview it.
                </p>
              )}
              <form onSubmit={runPreview} className="mt-4 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 font-inter text-xs text-[#6B7280]">
                  First current school year (starting year)
                  <input
                    value={setupYear}
                    onChange={(e) => {
                      setSetupYear(e.target.value);
                      setPreview(null);
                      setSetupError(null);
                    }}
                    maxLength={9}
                    className={`w-48 ${input}`}
                  />
                </label>
                <button type="submit" disabled={previewing || parseSchoolYearStart(setupYear) === null} className={secondary}>
                  {previewing ? "Preparing..." : "Preview setup"}
                </button>
              </form>

              {preview && (
                <div className="mt-5">
                  {preview.start_year !== calendarStart && (
                    <p className="mb-3 rounded-lg bg-[#FFF7ED] px-3 py-2 font-inter text-sm text-[#9A3412]">
                      By today&apos;s date the school year is {yearLabel(calendarStart)}, but you selected {yearLabel(preview.start_year)}.
                    </p>
                  )}
                  <PreviewFigures preview={preview} />
                  <button type="button" onClick={() => setConfirming(true)} disabled={preview.already_set_up || !overview.readiness.ready} className={`mt-4 ${primary}`}>
                    Set up {yearLabel(preview.start_year)}
                  </button>
                </div>
              )}
              {setupError && !confirming && (
                <p role="alert" className="mt-3 font-inter text-sm text-[#E53E3E]">{setupError}</p>
              )}
            </section>
          )}
        </div>
      )}

      {yearPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="add-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl sm:p-8">
            <h2 id="add-title" className="font-outfit text-2xl font-semibold text-[#121212]">
              Add {yearLabel(yearPreview.start_year)}?
            </h2>
            {yearPreview.already_added ? (
              <p className={`mt-3 ${muted}`}>That school year already exists.</p>
            ) : (
              <>
                {yearPreview.assignable > 0 && (
                  <p className="mt-3 rounded-lg bg-[#FFF7ED] px-3 py-2 font-inter text-sm text-[#9A3412]">
                    Once reports are assigned to it, this year can&apos;t be removed.
                  </p>
                )}
                <label className="mt-5 flex flex-col gap-1 font-inter text-sm text-[#30343B]">
                  Type {yearLabel(yearPreview.start_year)} to confirm
                  <input value={yearConfirmation} onChange={(e) => setYearConfirmation(e.target.value)} disabled={adding} autoFocus maxLength={9} className={`w-48 ${input}`} />
                </label>
              </>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              {!yearPreview.already_added && (
                <button type="button" onClick={addYear} disabled={adding || yearConfirmation.trim() !== yearLabel(yearPreview.start_year)} className={primary}>
                  {adding ? "Adding..." : "Add year"}
                </button>
              )}
              <button type="button" onClick={() => setYearPreview(null)} disabled={adding} className={secondary}>Cancel</button>
            </div>
          </section>
        </div>
      )}

      {removing !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="remove-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl sm:p-8">
            <h2 id="remove-title" className="font-outfit text-2xl font-semibold text-[#121212]">Remove {yearLabel(removing)}?</h2>
            <p className={`mt-2 ${muted}`}>Only a year with no reports, teacher records, statistics or rollover can be removed.</p>
            <label className="mt-5 flex flex-col gap-1 font-inter text-sm text-[#30343B]">
              Type {yearLabel(removing)} to confirm
              <input value={removeConfirmation} onChange={(e) => setRemoveConfirmation(e.target.value)} disabled={removeBusy} autoFocus maxLength={9} className={`w-48 ${input}`} />
            </label>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" onClick={removeYear} disabled={removeBusy || removeConfirmation.trim() !== yearLabel(removing)} className={primary}>
                {removeBusy ? "Removing..." : "Remove year"}
              </button>
              <button type="button" onClick={() => setRemoving(null)} disabled={removeBusy} className={secondary}>Cancel</button>
            </div>
          </section>
        </div>
      )}

      {confirming && preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl sm:p-8">
            <h2 id="confirm-title" className="font-outfit text-2xl font-semibold text-[#121212]">
              Set up {yearLabel(preview.start_year)} as the current school year?
            </h2>
            <p className={`mt-2 mb-4 ${muted}`}>This runs once and can&apos;t be undone from this page.</p>
            <PreviewFigures preview={preview} />
            <label className="mt-5 flex flex-col gap-1 font-inter text-sm text-[#30343B]">
              Type {yearLabel(preview.start_year)} to confirm
              <input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} disabled={running} autoFocus maxLength={9} className={`w-48 ${input}`} />
            </label>
            <label className="mt-3 flex items-start gap-2 font-inter text-sm text-[#30343B]">
              <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} disabled={running} className="mt-1" />
              I have confirmed that a current database backup or recovery point exists.
            </label>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" onClick={runSetup} disabled={running || !backup || confirmation.trim() !== yearLabel(preview.start_year)} className={primary}>
                {running ? "Setting up... don't close this page" : "Run setup"}
              </button>
              <button type="button" onClick={() => { setConfirming(false); setConfirmation(""); setBackup(false); }} disabled={running} className={secondary}>
                Cancel
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
