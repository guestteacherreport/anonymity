"use client";

import { useState } from "react";

// Search the teacher records by name and pick one (admin link / correction).

type Found = { id: number; name: string | null; schools: { school_name: string | null; city: string | null; state: string | null } | null };

type Props = {
  initialQuery: string;
  selected: number | null;
  onSelect: (teacherId: number | null) => void;
};

export default function TeacherPicker({ initialQuery, selected, onSelect }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Found[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    if (searching) return;
    setSearching(true);
    setError(null);
    onSelect(null);
    try {
      const res = await fetch(`/api/admin/teachers?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!res.ok || !data.success) setError(data.message || "Could not search teachers");
      else setResults(data.teachers || []);
    } catch {
      setError("Could not search teachers");
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="mt-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Teacher name"
          placeholder="Teacher name"
          className="h-9 flex-1 rounded-md border border-[#EFF0F2] px-3 font-inter text-sm"
        />
        <button type="submit" disabled={searching} className="cursor-pointer h-9 rounded-md border border-[#EFF0F2] px-3 font-inter text-sm disabled:opacity-50">
          Search
        </button>
      </form>

      {error && <p className="mt-2 font-inter text-sm text-[#991B1B]" role="alert">{error}</p>}

      {results && (
        <ul className="mt-3 flex max-h-48 flex-col gap-1 overflow-y-auto">
          {results.length === 0 && <li className="font-inter text-sm text-[#6B7280]">No teachers found.</li>}
          {results.map((t) => (
            <li key={t.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 font-inter text-sm hover:bg-[#F8FAFF]">
                <input type="radio" name="teacher" checked={selected === t.id} onChange={() => onSelect(t.id)} />
                <span>
                  <span className="font-semibold">{t.name}</span>
                  {t.schools?.school_name ? ` — ${[t.schools.school_name, t.schools.city, t.schools.state].filter(Boolean).join(", ")}` : ""}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
