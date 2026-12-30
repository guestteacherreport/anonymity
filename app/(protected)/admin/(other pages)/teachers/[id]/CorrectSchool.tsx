"use client";

import { useEffect, useId, useState } from "react";

// "This school was entered by mistake" (not a transfer, which is done by editing
// the teacher). The server refuses when anything else depends on the school.

interface School {
  id: number;
  school_name: string;
  city: string | null;
  state: string | null;
}

const label = (s: School) => [s.school_name, s.city, s.state].filter(Boolean).join(", ");
const input = "w-full rounded-lg border border-[#D1D5DB] px-3 py-2 font-inter text-sm";
const button = "cursor-pointer rounded-lg bg-[#0171F9] px-4 py-2 font-inter text-sm font-medium text-white disabled:opacity-40";
const note = "px-3 py-2 text-[#6F6C70]";

export default function CorrectSchool({
  teacherId,
  currentSchoolId,
  currentSchoolName,
  onCorrected,
}: {
  teacherId: string;
  currentSchoolId: number;
  currentSchoolName: string;
  onCorrected: () => void;
}) {
  const uid = useId();
  const [text, setText] = useState("");
  const [lookup, setLookup] = useState<{ term: string; schools: School[]; failed: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [school, setSchool] = useState<School | null>(null);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const term = text.trim();
  // A chosen school fills the box; nothing is searched until it is edited.
  const wanted = !school && term.length >= 2;
  const searching = wanted && lookup?.term !== term; // the last answer is for other text
  const results = lookup?.term === term ? lookup.schools : [];

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/schoolSearch?search=${encodeURIComponent(term)}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error("search failed");
        setLookup({ term, schools: data.schools.filter((s: School) => s.id !== currentSchoolId), failed: false });
        setActive(-1);
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        setLookup({ term, schools: [], failed: true });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, wanted, currentSchoolId]);

  const choose = (s: School) => {
    setSchool(s);
    setText(label(s));
    setOpen(false);
  };

  async function correct() {
    if (!school) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/teachers/${teacherId}/correct-school`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedSchoolId: currentSchoolId, schoolId: school.id, reason }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || "Could not correct the school");
      setSchool(null);
      setText("");
      setReason("");
      setMessage({ ok: true, text: "School corrected." });
      onCorrected();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Could not correct the school" });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <details className="mb-6 rounded-xl bg-white p-5 font-inter text-sm">
      <summary className="cursor-pointer font-semibold text-[#121212]">Correct a wrong school</summary>
      <p className="mt-2 text-[#6B7280]">
        Only for a school that was entered by mistake. It disappears from the teacher&apos;s history. If the teacher really
        moved, edit the teacher on the Teachers list instead.
      </p>

      <div className="relative mt-3">
        <input
          type="text"
          role="combobox"
          aria-label="Correct school name"
          aria-expanded={open && wanted}
          aria-controls={`${uid}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          className={input}
          value={text}
          placeholder="Type at least 2 letters of the correct school name"
          onChange={(e) => {
            setText(e.target.value);
            setSchool(null);
            setMessage(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && open && results[active]) {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {open && wanted && (
          <ul
            id={`${uid}-list`}
            role="listbox"
            aria-label="Matching schools"
            className="absolute left-0 right-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-lg border border-[#E5E7EB] bg-white shadow-lg"
          >
            {searching ? (
              <li className={note}>Searching...</li>
            ) : lookup?.failed ? (
              <li className="px-3 py-2 text-[#E53E3E]">Could not search schools.</li>
            ) : results.length === 0 ? (
              <li className={note}>No other school matches.</li>
            ) : (
              results.map((s, i) => (
                <li
                  key={s.id}
                  role="option"
                  aria-selected={i === active}
                  // mousedown, not click: the box must not lose focus first
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(s);
                  }}
                  className={`cursor-pointer px-3 py-2 text-[#323152] hover:bg-[#F3F4F5] ${i === active ? "bg-[#F3F4F5]" : ""}`}
                >
                  {label(s)}
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      <textarea className={`${input} mt-3`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the correction" aria-label="Reason for the correction" />
      <button type="button" className={`${button} mt-3`} disabled={busy || !school || !reason.trim()} onClick={() => setConfirming(true)}>
        Correct school
      </button>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mt-3 ${message.ok ? "text-[#15803D]" : "text-[#E53E3E]"}`}>{message.text}</p>
      )}

      {confirming && school && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !busy && setConfirming(false)}
          onKeyDown={(e) => e.key === "Escape" && !busy && setConfirming(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${uid}-title`}
            aria-describedby={`${uid}-text`}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id={`${uid}-title`} className="font-outfit text-lg font-semibold text-[#121212]">Correct this school?</h3>
            <p id={`${uid}-text`} className="mt-2 text-[#414141]">
              <strong>{currentSchoolName}</strong>{" "}was entered by mistake. It will be removed from this teacher&apos;s history
              and replaced by <strong>{label(school)}</strong>.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                autoFocus
                disabled={busy}
                onClick={() => setConfirming(false)}
                className="cursor-pointer rounded-lg border border-[#D1D5DB] px-4 py-2 font-medium text-[#414141] disabled:opacity-40"
              >
                Cancel
              </button>
              <button type="button" className={button} disabled={busy} onClick={correct}>
                {busy ? "Correcting..." : "Yes, correct it"}
              </button>
            </div>
          </div>
        </div>
      )}
    </details>
  );
}
