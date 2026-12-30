"use client";

import TeacherPicker from "@/app/components/TeacherPicker";
import { Report } from "@/lib/types";
import { useState } from "react";

// Admin: pick the teacher record for a review that has none. The server decides
// whether the link is allowed; without an employment record for that school and
// year it asks for a note describing the evidence.

type Props = {
  report: Report;
  onLinked: (teacherId: number, message: string) => void;
  onClose: () => void;
};

export default function LinkTeacherModal({ report, onLinked, onClose }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const link = () =>
    run(async () => {
      const res = await fetch(`/api/reports/${report.id}/link-teacher`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teacherId: selected, note }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) return setError(data.message || "Could not link the teacher");
      onLinked(selected as number, data.message);
    });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Link teacher"
        className="w-full max-w-[480px] rounded-xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-outfit text-lg font-semibold text-[#030711]">Link teacher</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="cursor-pointer text-[#6B7280] disabled:opacity-40">✕</button>
        </div>

        <p className="mt-2 font-inter text-sm text-[#030711]">
          RPT-{String(report.id)}: the review names <span className="font-semibold">{report.teacher_name}</span> at {report.school_name}
          {report.date_of_assignment ? ` (${report.date_of_assignment})` : ""}.
        </p>

        <TeacherPicker initialQuery={report.teacher_name || ""} selected={selected} onSelect={setSelected} />

        <label className="mt-3 block font-inter text-sm text-[#030711]">
          Evidence (required if there is no record of this teacher at that school in that year)
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={3}
            className="mt-1 w-full rounded-md border border-[#EFF0F2] px-3 py-2 font-inter text-sm"
          />
        </label>

        {error && (
          <p className="mt-3 font-inter text-sm text-[#991B1B]" role="alert">{error}</p>
        )}

        <p className="mt-3 font-inter text-xs text-[#6B7280]">
          The review will count towards this teacher&apos;s profile and ratings. A wrong link can be corrected from the link history.
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cursor-pointer h-9 rounded-md border border-[#EFF0F2] px-3 font-inter text-sm disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={link}
            disabled={busy || selected === null}
            className="cursor-pointer h-9 rounded-md bg-[#030711] px-4 font-inter text-sm text-white disabled:opacity-50"
          >
            Link teacher
          </button>
        </div>
      </div>
    </div>
  );
}
