"use client";

import TeacherPicker from "@/app/components/TeacherPicker";
import { Report } from "@/lib/types";
import { useEffect, useState } from "react";

// Admin: who linked this review to a teacher, when and on what evidence, and
// removing or moving that link. The server decides whether it is allowed.

type Entry = {
  id: number;
  action: "linked" | "moved" | "unlinked";
  previous_teacher_id: number | null;
  previous_teacher_name: string | null;
  new_teacher_id: number | null;
  new_teacher_name: string | null;
  performed_by_name: string;
  performed_at: string;
  had_employment_record: boolean | null;
  note: string | null;
};

type Props = {
  report: Report;
  onCorrected: (teacherId: number | null, message: string) => void;
  onClose: () => void;
};

const teacherLabel = (id: number | null, name: string | null) => (id === null ? "no teacher" : `${name || "Unnamed"} (#${id})`);

export default function TeacherLinkHistoryModal({ report, onCorrected, onClose }: Props) {
  const [history, setHistory] = useState<Entry[] | null>(null);
  const [mode, setMode] = useState<"unlink" | "move">("unlink");
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const res = await fetch(`/api/reports/${report.id}/teacher-link`);
        const data = await res.json();
        if (stale) return;
        if (!res.ok || !data.success) setError(data.message || "Could not load the history");
        else setHistory(data.history);
      } catch {
        if (!stale) setError("Could not load the history");
      }
    })();
    return () => {
      stale = true;
    };
  }, [report.id]);

  const current = history?.length ? history[history.length - 1].new_teacher_id : null;

  const correct = async () => {
    if (busy || current === null) return;
    setBusy(true);
    setError(null);
    const teacherId = mode === "move" ? selected : null;
    try {
      const res = await fetch(`/api/reports/${report.id}/teacher-link`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedTeacherId: current, teacherId, note }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) setError(data.message || "Could not correct the link");
      else onCorrected(teacherId, data.message);
    } catch {
      setError("Could not correct the link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Teacher link"
        className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-outfit text-lg font-semibold text-[#030711]">Teacher link — RPT-{String(report.id)}</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="cursor-pointer text-[#6B7280] disabled:opacity-40">✕</button>
        </div>

        <ul className="mt-3 flex flex-col gap-2">
          {!history && !error && <li className="font-inter text-sm text-[#6B7280]">Loading…</li>}
          {history?.map((e) => (
            <li key={e.id} className="rounded-md border border-[#EFF0F2] px-3 py-2 font-inter text-sm text-[#030711]">
              <p>
                <span className="font-semibold capitalize">{e.action}</span>:{" "}
                {teacherLabel(e.previous_teacher_id, e.previous_teacher_name)} → {teacherLabel(e.new_teacher_id, e.new_teacher_name)}
              </p>
              <p className="text-xs text-[#6B7280]">
                {e.performed_by_name}, {new Date(e.performed_at).toLocaleString()}
                {e.had_employment_record === null ? "" : e.had_employment_record ? " · employment record" : " · no employment record"}
              </p>
              {e.note && <p className="mt-1 whitespace-pre-wrap">{e.note}</p>}
            </li>
          ))}
        </ul>

        {current !== null && (
          <>
            <fieldset className="mt-4 flex gap-4 font-inter text-sm">
              <legend className="mb-1 font-semibold">Correct the link</legend>
              <label className="flex cursor-pointer items-center gap-1">
                <input type="radio" checked={mode === "unlink"} onChange={() => setMode("unlink")} /> Remove it
              </label>
              <label className="flex cursor-pointer items-center gap-1">
                <input type="radio" checked={mode === "move"} onChange={() => setMode("move")} /> Move to another teacher
              </label>
            </fieldset>

            {mode === "move" && (
              <TeacherPicker initialQuery={report.teacher_name || ""} selected={selected} onSelect={setSelected} />
            )}

            <label className="mt-3 block font-inter text-sm text-[#030711]">
              Reason and evidence (required)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
                rows={3}
                className="mt-1 w-full rounded-md border border-[#EFF0F2] px-3 py-2 font-inter text-sm"
              />
            </label>
            <p className="mt-2 font-inter text-xs text-[#6B7280]">
              The previous teacher&apos;s figures are reduced and their AI summary is rewritten without this review.
            </p>
          </>
        )}

        {error && <p className="mt-3 font-inter text-sm text-[#991B1B]" role="alert">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="cursor-pointer h-9 rounded-md border border-[#EFF0F2] px-3 font-inter text-sm disabled:opacity-50">
            Close
          </button>
          {current !== null && (
            <button
              onClick={correct}
              disabled={busy || !note.trim() || (mode === "move" && selected === null)}
              className="cursor-pointer h-9 rounded-md bg-[#030711] px-4 font-inter text-sm text-white disabled:opacity-50"
            >
              Save correction
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
