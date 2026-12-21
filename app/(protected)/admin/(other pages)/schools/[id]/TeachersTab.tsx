"use client";

import { useState, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { TeacherTableSkeleton } from "@/app/components/AdminSkeletons";
import { DeleteWarningIcon } from "@/lib/icons";
import Pagination, { PaginationControls } from "@/app/components/Pagination";
import { clampPage } from "@/lib/pagination";
import { BULK_TEACHER_LIMIT, parseTeacherNames, teacherNameKey } from "@/lib/teacherBulk";
import { aggregateRatingValue, earlierReviewsText, formatAggregateRating, hasNewRatings } from "@/lib/reviewQuestions";
import { type TeacherListState, type TeacherRisk } from "./teacherList";

// The Teachers tab of School Details: the teacher list plus its Add / Edit
// sidebars and Delete dialog. Moved out of page.tsx unchanged so the page can
// load it on demand (it is only shown after the Teachers tab is opened).

// ─── Icon Components ──────────────────────────────────────────────────────────

const SentimentSmileIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <g clipPath="url(#clip0_teachers_smile)">
      <path d="M9.53792 6C9.66836 6.20146 9.84979 6.3676 10.0652 6.48277C10.2805 6.59795 10.5227 6.65839 10.769 6.65839C11.0152 6.65839 11.2574 6.59795 11.4728 6.48277C11.6881 6.3676 11.8696 6.20146 12 6M6.46144 6C6.33097 6.20132 6.14956 6.36733 5.93426 6.48242C5.71897 6.59751 5.47687 6.65789 5.23072 6.65789C4.98457 6.65789 4.74247 6.59751 4.52718 6.48242C4.31188 6.36733 4.13047 6.20132 4 6M4.30752 9.62581C4.61131 10.3289 5.12406 10.9296 5.78115 11.352C6.43825 11.7745 7.21029 12 8 12C8.78971 12 9.56175 11.7745 10.2188 11.352C10.8759 10.9296 11.3887 10.3289 11.6925 9.62581" stroke="#191919" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.00033 15.3337C12.0503 15.3337 15.3337 12.0503 15.3337 8.00033C15.3337 3.95033 12.0503 0.666992 8.00033 0.666992C3.95033 0.666992 0.666992 3.95033 0.666992 8.00033C0.666992 12.0503 3.95033 15.3337 8.00033 15.3337Z" stroke="#191919" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <defs>
      <clipPath id="clip0_teachers_smile"><rect width="16" height="16" fill="white" /></clipPath>
    </defs>
  </svg>
);

const FilterFunnelIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <path d="M13.9848 3.19692C13.9848 2.778 13.9848 2.56854 13.9025 2.40845C13.831 2.26781 13.7168 2.15339 13.5763 2.08154C13.4163 2 13.2068 2 12.7879 2H3.21254C2.79362 2 2.58416 2 2.42407 2.08154C2.28332 2.15326 2.16888 2.2677 2.09717 2.40845C2.01563 2.56854 2.01562 2.778 2.01562 3.19692V3.74825C2.01562 3.93152 2.01562 4.02279 2.03657 4.10882C2.05489 4.18541 2.08518 4.25862 2.12634 4.32576C2.17197 4.40057 2.23705 4.46565 2.36572 4.59507L6.15322 8.38181C6.28263 8.51123 6.34772 8.57631 6.39335 8.65112C6.43474 8.71894 6.46466 8.79126 6.48312 8.86806C6.50406 8.95334 6.50406 9.04386 6.50406 9.22265V12.7805C6.50406 13.4216 6.50406 13.7425 6.63872 13.9355C6.69714 14.019 6.77199 14.0896 6.85869 14.1432C6.94539 14.1967 7.04211 14.2319 7.14292 14.2467C7.37557 14.2811 7.66283 14.1382 8.23585 13.851L8.83431 13.5517C9.07519 13.4321 9.19488 13.3722 9.28241 13.2824C9.36005 13.2031 9.41907 13.1076 9.45521 13.0027C9.49636 12.8845 9.49636 12.7498 9.49636 12.4813V9.22863C9.49636 9.04535 9.49636 8.95409 9.5173 8.86806C9.53562 8.79147 9.56592 8.71826 9.60707 8.65112C9.65195 8.57631 9.71704 8.51198 9.84421 8.3848L9.8472 8.38181L13.6347 4.59507C13.7634 4.46565 13.8277 4.40057 13.8741 4.32576C13.9155 4.25793 13.9454 4.18562 13.9638 4.10882C13.9848 4.02429 13.9848 3.93302 13.9848 3.75423V3.19692Z" stroke="#191919" strokeWidth="0.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ChevronDownSmallIcon = () => (
  <svg width="9" height="6" viewBox="0 0 9 6" fill="none">
    <path fillRule="evenodd" clipRule="evenodd" d="M4.91753 4.91753C4.79251 5.04251 4.62297 5.11272 4.44619 5.11272C4.26942 5.11272 4.09988 5.04251 3.97486 4.91753L0.203526 1.14619C0.139852 1.08469 0.0890639 1.01113 0.0541246 0.929795C0.0191852 0.848459 0.000794382 0.760979 2.51709e-05 0.67246C-0.00074404 0.58394 0.0161239 0.496154 0.0496445 0.414223C0.0831651 0.332292 0.132667 0.257857 0.195262 0.195262C0.257857 0.132667 0.332292 0.0831648 0.414223 0.0496442C0.496154 0.0161236 0.58394 -0.00074404 0.67246 2.51714e-05C0.760979 0.000794382 0.848459 0.0191852 0.929795 0.0541246C1.01113 0.0890639 1.08469 0.139852 1.14619 0.203525L4.44619 3.50353L7.74619 0.203525C7.87193 0.0820866 8.04033 0.0148904 8.21513 0.0164093C8.38992 0.0179282 8.55713 0.0880407 8.68074 0.211646C8.80434 0.335252 8.87446 0.50246 8.87598 0.677258C8.87749 0.852056 8.8103 1.02046 8.68886 1.14619L4.91753 4.91753Z" fill="#1E1E1E" />
  </svg>
);

const AddCircleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <path d="M7.99967 1.3335C4.31967 1.3335 1.33301 4.32016 1.33301 8.00016C1.33301 11.6802 4.31967 14.6668 7.99967 14.6668C11.6797 14.6668 14.6663 11.6802 14.6663 8.00016C14.6663 4.32016 11.6797 1.3335 7.99967 1.3335ZM10.6663 8.66683H8.66634V10.6668C8.66634 11.0335 8.36634 11.3335 7.99967 11.3335C7.63301 11.3335 7.33301 11.0335 7.33301 10.6668V8.66683H5.33301C4.96634 8.66683 4.66634 8.36683 4.66634 8.00016C4.66634 7.6335 4.96634 7.3335 5.33301 7.3335H7.33301V5.3335C7.33301 4.96683 7.63301 4.66683 7.99967 4.66683C8.36634 4.66683 8.66634 4.96683 8.66634 5.3335V7.3335H10.6663C11.033 7.3335 11.333 7.6335 11.333 8.00016C11.333 8.36683 11.033 8.66683 10.6663 8.66683Z" fill="#0171F9" />
  </svg>
);

const TrashIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d="M5.8335 17.5C5.37516 17.5 4.98294 17.3369 4.65683 17.0108C4.33072 16.6847 4.16738 16.2922 4.16683 15.8333V5H3.3335V3.33333H7.50016V2.5H12.5002V3.33333H16.6668V5H15.8335V15.8333C15.8335 16.2917 15.6704 16.6842 15.3443 17.0108C15.0182 17.3375 14.6257 17.5006 14.1668 17.5H5.8335ZM14.1668 5H5.8335V15.8333H14.1668V5ZM7.50016 14.1667H9.16683V6.66667H7.50016V14.1667ZM10.8335 14.1667H12.5002V6.66667H10.8335V14.1667Z" fill="#34373F" />
  </svg>
);

const EditIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M4.16667 15.8333H5.35417L13.5 7.6875L12.3125 6.5L4.16667 14.6458V15.8333ZM3.33333 17.5C3.09722 17.5 2.89944 17.42 2.74 17.26C2.58056 17.1 2.50056 16.9022 2.5 16.6667V14.6458C2.5 14.4236 2.54167 14.2117 2.625 14.01C2.70833 13.8083 2.82639 13.6314 2.97917 13.4792L13.5 2.97917C13.6667 2.82639 13.8508 2.70833 14.0525 2.625C14.2542 2.54167 14.4658 2.5 14.6875 2.5C14.9092 2.5 15.1244 2.54167 15.3333 2.625C15.5422 2.70833 15.7228 2.83333 15.875 3L17.0208 4.16667C17.1875 4.31944 17.3089 4.5 17.385 4.70833C17.4611 4.91667 17.4994 5.125 17.5 5.33333C17.5 5.55556 17.4617 5.7675 17.385 5.96917C17.3083 6.17083 17.1869 6.35472 17.0208 6.52083L6.52083 17.0208C6.36806 17.1736 6.19083 17.2917 5.98917 17.375C5.7875 17.4583 5.57583 17.5 5.35417 17.5H3.33333ZM12.8958 7.10417L12.3125 6.5L13.5 7.6875L12.8958 7.10417Z" fill="#333333" />
  </svg>
);

// ─── Teacher Types & Data ─────────────────────────────────────────────────────

interface Teacher {
  id: number;
  name: string;
  total_reports: number;
  avg_rating: number;
  rating_review_count?: number | null;
  rating_avg?: number | string | null;
  risk: TeacherRisk;
  status: string;
  city?: string | null;
  state?: string | null;
  zipcode?: string | null;
}

const teacherRiskStyles: Record<TeacherRisk, { bg: string; text: string }> = {
  High: { bg: "bg-[#FFECEC]", text: "text-[#E53E3E]" },
  Medium: { bg: "bg-[#FFF4E0]", text: "text-[#FFA600]" },
  Low: { bg: "bg-[#E6FBF0]", text: "text-[#22A45D]" },
};

// ─── Add Teacher Sidebar ──────────────────────────────────────────────────────

const CloseIcon = () => (
  <svg width="25" height="25" viewBox="0 0 34 34" fill="none">
    <path d="M17.0001 18.9835L10.0585 25.9251C9.79874 26.1849 9.46819 26.3147 9.0668 26.3147C8.66541 26.3147 8.33485 26.1849 8.07513 25.9251C7.81541 25.6654 7.68555 25.3349 7.68555 24.9335C7.68555 24.5321 7.81541 24.2015 8.07513 23.9418L15.0168 17.0001L8.07513 10.0585C7.81541 9.79874 7.68555 9.46819 7.68555 9.0668C7.68555 8.66541 7.81541 8.33485 8.07513 8.07513C8.33485 7.81541 8.66541 7.68555 9.0668 7.68555C9.46819 7.68555 9.79874 7.81541 10.0585 8.07513L17.0001 15.0168L23.9418 8.07513C24.2015 7.81541 24.5321 7.68555 24.9335 7.68555C25.3349 7.68555 25.6654 7.81541 25.9251 8.07513C26.1849 8.33485 26.3147 8.66541 26.3147 9.0668C26.3147 9.46819 26.1849 9.79874 25.9251 10.0585L18.9835 17.0001L25.9251 23.9418C26.1849 24.2015 26.3147 24.5321 26.3147 24.9335C26.3147 25.3349 26.1849 25.6654 25.9251 25.9251C25.6654 26.1849 25.3349 26.3147 24.9335 26.3147C24.5321 26.3147 24.2015 26.1849 23.9418 25.9251L17.0001 18.9835Z" fill="#212121" />
  </svg>
);

const ChevronDownIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <g clipPath="url(#chevron-clip)">
      <path fillRule="evenodd" clipRule="evenodd" d="M8.47124 10.4712C8.34622 10.5962 8.17668 10.6664 7.9999 10.6664C7.82313 10.6664 7.65359 10.5962 7.52857 10.4712L3.75724 6.6999C3.63580 6.5786 3.56860 6.4102 3.57012 6.2354C3.57164 6.0606 3.64175 5.8934 3.76536 5.7698C3.88896 5.6462 4.05617 5.5761 4.23097 5.5746C4.40577 5.5731 4.57417 5.6403 4.6999 5.7617L7.9999 9.0617L11.2999 5.7617C11.4256 5.6403 11.594 5.5731 11.7688 5.5746C11.9436 5.5761 12.1108 5.6462 12.2344 5.7698C12.3581 5.8934 12.4282 6.0606 12.4297 6.2354C12.4312 6.4102 12.364 6.5786 12.2426 6.6999L8.47124 10.4712Z" fill="#1E1E1E" fillOpacity="0.6" />
    </g>
    <defs>
      <clipPath id="chevron-clip"><rect width="16" height="16" fill="white" /></clipPath>
    </defs>
  </svg>
);

interface AddTeacherSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  schoolId: string;
  onTeacherAdded: (addedCount: number) => void;
}

interface EditTeacherSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: Teacher | null;
  onTeacherUpdated: () => void;
}

interface SkippedTeachers {
  alreadyAtSchool: string[];
  duplicatesInList: string[];
  tooLong: string[];
}

// One form for adding one or many teachers: each name is a tag. Press Enter
// to add a tag; pasting several lines adds one tag per line. Commas are kept
// as part of a name ("Smith, John").
function AddTeacherSidebar({ isOpen, onClose, schoolId, onTeacherAdded }: AddTeacherSidebarProps) {
  const [names, setNames] = useState<string[]>([]);
  const [nameInput, setNameInput] = useState("");
  const [status, setStatus] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zipcode, setZipcode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<SkippedTeachers | null>(null);

  // Adds names as tags, ignoring ones already tagged (case/spacing-insensitive).
  const addNames = (raw: string | string[]) => {
    const incoming = parseTeacherNames(raw);
    if (incoming.length === 0) return;
    setNames((prev) => {
      const seen = new Set(prev.map(teacherNameKey));
      const next = [...prev];
      for (const name of incoming) {
        const key = teacherNameKey(name);
        if (!seen.has(key)) {
          seen.add(key);
          next.push(name);
        }
      }
      return next;
    });
    setError(null);
  };

  const removeName = (index: number) => {
    setNames((prev) => prev.filter((_, i) => i !== index));
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addNames(nameInput);
      setNameInput("");
    } else if (e.key === "Backspace" && !nameInput && names.length > 0) {
      removeName(names.length - 1);
    }
  };

  const handleNamePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (/\r?\n/.test(text)) {
      e.preventDefault();
      addNames(nameInput + text);
      setNameInput("");
    }
  };

  const resetAndClose = () => {
    setNames([]);
    setNameInput("");
    setStatus("");
    setCity("");
    setState("");
    setZipcode("");
    setError(null);
    setSkipped(null);
    onClose();
  };

  const handleSave = async () => {
    setSkipped(null);

    // A name typed but not yet turned into a tag still counts.
    const pending = parseTeacherNames(nameInput);
    const allNames = [...names];
    const seen = new Set(allNames.map(teacherNameKey));
    for (const name of pending) {
      if (!seen.has(teacherNameKey(name))) {
        seen.add(teacherNameKey(name));
        allNames.push(name);
      }
    }

    if (allNames.length === 0 || !status) {
      setError("Please fill in all fields");
      return;
    }
    if (allNames.length > BULK_TEACHER_LIMIT) {
      setError(`You can add up to ${BULK_TEACHER_LIMIT} teachers at a time`);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const response = await fetch(`/api/admin/schools/${schoolId}/teachers`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          names: allNames,
          status,
          city: city.trim(),
          state: state.trim(),
          zipcode: zipcode.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to add teacher");
      }

      const addedCount: number = data.added?.length || 0;
      const skippedResult: SkippedTeachers = data.skipped;
      const skippedCount =
        skippedResult.alreadyAtSchool.length +
        skippedResult.duplicatesInList.length +
        skippedResult.tooLong.length;

      onTeacherAdded(addedCount);

      if (skippedCount === 0) {
        resetAndClose();
      } else {
        // Keep the panel open so the admin can see which names were skipped.
        setNames([]);
        setNameInput("");
        setSkipped(skippedResult);
      }
    } catch (err) {
      console.error("Error adding teacher:", err);
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  const totalNames = names.length + (nameInput.trim() ? 1 : 0);

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={resetAndClose}
        className={`fixed inset-0 bg-black/40 z-40 transition-opacity duration-300 ${isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      />

      {/* Sidebar panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full max-w-[524px] bg-white z-50 shadow-2xl flex flex-col transition-transform duration-300 ease-in-out ${isOpen ? "translate-x-0" : "translate-x-full"
          }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 pt-6 pb-6 sm:pb-6">
          <h2 className="font-inter font-semibold text-xl sm:text-[25px] text-[#212121] leading-6">Add Teacher</h2>
          <button
            onClick={resetAndClose}
            className="flex items-center justify-center hover:opacity-70 transition-opacity cursor-pointer flex-shrink-0"
            aria-label="Close sidebar"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Divider */}
        <div className="h-px bg-black/10 mx-0" />

        {/* Form */}
        <div className="flex flex-col gap-3 sm:gap-4 px-4 sm:px-6 pt-6 sm:pt-8 pb-6 overflow-y-auto">
          {/* Name tags field */}
          <div className="flex flex-col gap-0.5">
            <label htmlFor="teacher-name-input" className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Name</label>
            <div
              onClick={() => document.getElementById("teacher-name-input")?.focus()}
              className={`flex flex-wrap items-center gap-2 min-h-10 sm:min-h-12 px-3 sm:px-4 py-2 rounded-lg bg-[#F3F4F5] cursor-text focus-within:ring-2 focus-within:ring-[#0171F9]/30 transition ${loading ? "opacity-50 cursor-not-allowed" : ""}`}
            >
              {names.map((name, index) => (
                <span
                  key={`${name}-${index}`}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#0B77F9] bg-[#DBECFF] font-inter text-sm font-medium text-[#0B77F9]"
                >
                  {name}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeName(index);
                    }}
                    disabled={loading}
                    aria-label={`Remove ${name}`}
                    className="cursor-pointer hover:opacity-70 leading-none"
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                id="teacher-name-input"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={handleNameKeyDown}
                onPaste={handleNamePaste}
                onBlur={() => {
                  if (nameInput.trim()) {
                    addNames(nameInput);
                    setNameInput("");
                  }
                }}
                placeholder={names.length === 0 ? "Enter Name" : "Add another name"}
                disabled={loading}
                className="flex-1 min-w-[140px] bg-transparent font-inter font-normal text-sm text-[#121212] placeholder:text-[#6B7280] outline-none disabled:cursor-not-allowed"
              />
            </div>
            <p className="font-inter text-xs text-[#6B7280] mt-1">
              Press Enter after each name to add several teachers at once, or paste a list with one name per line.
              {totalNames > 0 && ` ${totalNames} ${totalNames === 1 ? "teacher" : "teachers"} (max ${BULK_TEACHER_LIMIT}).`}
            </p>
          </div>

          {/* Status field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Status</label>
            <div className="relative">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                disabled={loading}
                className="appearance-none w-full h-10 sm:h-12 px-3 sm:px-4 pr-10 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="" disabled>Select</option>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
              <span className="pointer-events-none absolute right-3 sm:right-4 top-1/2 -translate-y-1/2">
                <ChevronDownIcon />
              </span>
            </div>
          </div>

          {/* City field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">City</label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Enter City"
              disabled={loading}
              className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
            {/* State field */}
            <div className="flex flex-col gap-0.5 flex-1">
              <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">State</label>
              <input
                type="text"
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="Enter State"
                disabled={loading}
                className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>

            {/* Zipcode field */}
            <div className="flex flex-col gap-0.5 flex-1">
              <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Zipcode</label>
              <input
                type="text"
                inputMode="numeric"
                value={zipcode}
                onChange={(e) => setZipcode(e.target.value)}
                placeholder="Enter Zipcode"
                disabled={loading}
                className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
          </div>

          <p className="font-inter text-xs text-[#6B7280] -mt-1">
            Status and location apply to every teacher added. Leave location blank to use the school&apos;s city, state and zipcode.
          </p>

          {/* Skipped names from the last save */}
          {skipped && (
            <div className="rounded-lg bg-[#FFF4E0] px-3 py-2 font-inter text-sm text-[#8A5A00] flex flex-col gap-1">
              {skipped.alreadyAtSchool.length > 0 && (
                <p>Already at this school (skipped): {skipped.alreadyAtSchool.join(", ")}</p>
              )}
              {skipped.duplicatesInList.length > 0 && (
                <p>Repeated in the list (added once): {skipped.duplicatesInList.join(", ")}</p>
              )}
              {skipped.tooLong.length > 0 && (
                <p>Name too long (skipped): {skipped.tooLong.join(", ")}</p>
              )}
            </div>
          )}

          {/* Error message */}
          {error && (
            <div className="rounded-lg font-inter text-sm text-[#E02C2C]">
              {error}
            </div>
          )}

          {/* Save button */}
          <button
            onClick={handleSave}
            disabled={loading}
            className="flex items-center justify-center mt-6 sm:mt-8 px-4 sm:px-5 py-3 rounded-lg bg-[#0171F9] font-inter font-semibold text-sm sm:text-md text-white leading-6 hover:bg-[#0161dd] transition-colors cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {loading ? "Saving..." : totalNames > 1 ? `Save ${totalNames} Teachers` : "Save"}
          </button>
        </div>
      </div>
    </>
  );
}

// ─── Edit Teacher Sidebar ──────────────────────────────────────────────────────

function EditTeacherSidebar({ isOpen, onClose, teacher, onTeacherUpdated }: EditTeacherSidebarProps) {
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zipcode, setZipcode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (teacher) {
      setName(teacher.name);
      // Stored as 1 (Active) / 0 (Inactive); older rows may hold 2 for
      // Inactive, so anything other than 1 maps to the Inactive option.
      setStatus(String(teacher.status) === "1" ? "1" : "0");
      setCity(teacher.city || "");
      setState(teacher.state || "");
      setZipcode(teacher.zipcode || "");
    }
  }, [teacher]);

  const handleSave = async () => {
    if (!name.trim() || !status) {
      setError("Please fill in all fields");
      return;
    }

    if (!teacher) {
      setError("Teacher data is missing");
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const response = await fetch(`/api/teachers/${teacher.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: name.trim(),
          status,
          city: city.trim(),
          state: state.trim(),
          zipcode: zipcode.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to update teacher");
      }

      onTeacherUpdated();
      onClose();
    } catch (err) {
      console.error("Error updating teacher:", err);
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-black/40 z-40 transition-opacity duration-300 ${isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      />

      {/* Sidebar panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full max-w-[524px] bg-white z-50 shadow-2xl flex flex-col transition-transform duration-300 ease-in-out ${isOpen ? "translate-x-0" : "translate-x-full"
          }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 pt-6 pb-6 sm:pb-6">
          <h2 className="font-inter font-semibold text-xl sm:text-[25px] text-[#212121] leading-6">Edit Teacher</h2>
          <button
            onClick={onClose}
            className="flex items-center justify-center hover:opacity-70 transition-opacity cursor-pointer flex-shrink-0"
            aria-label="Close sidebar"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Divider */}
        <div className="h-px bg-black/10 mx-0" />

        {/* Form */}
        <div className="flex flex-col gap-3 sm:gap-4 px-4 sm:px-6 pt-6 sm:pt-8">
          {/* Name field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter Name"
              disabled={loading}
              className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          {/* Status field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Status</label>
            <div className="relative">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                disabled={loading}
                className="appearance-none w-full h-10 sm:h-12 px-3 sm:px-4 pr-10 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="" disabled>Select</option>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
              <span className="pointer-events-none absolute right-3 sm:right-4 top-1/2 -translate-y-1/2">
                <ChevronDownIcon />
              </span>
            </div>
          </div>

          {/* City field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">City</label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Enter City"
              disabled={loading}
              className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
            {/* State field */}
            <div className="flex flex-col gap-0.5 flex-1">
              <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">State</label>
              <input
                type="text"
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="Enter State"
                disabled={loading}
                className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>

            {/* Zipcode field */}
            <div className="flex flex-col gap-0.5 flex-1">
              <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">Zipcode</label>
              <input
                type="text"
                inputMode="numeric"
                value={zipcode}
                onChange={(e) => setZipcode(e.target.value)}
                placeholder="Enter Zipcode"
                disabled={loading}
                className="h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 focus:ring-[#0171F9]/30 transition disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
          </div>

          {/* Error message */}
          {error && (
            <div className="rounded-lg font-inter text-sm text-[#E02C2C]">
              {error}
            </div>
          )}

          {/* Save button */}
          <button
            onClick={handleSave}
            disabled={loading}
            className="flex items-center justify-center mt-6 sm:mt-8 px-4 sm:px-5 py-3 rounded-lg bg-[#0171F9] font-inter font-semibold text-sm sm:text-md text-white leading-6 hover:bg-[#0161dd] transition-colors cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {loading ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </>
  );
}

// ─── Delete Confirmation Modal ────────────────────────────────────────────────



interface DeleteConfirmationModalProps {
  isOpen: boolean;
  title: string;
  confirmText?: string;
  cancelText?: string;
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function DeleteConfirmationModal({
  isOpen,
  title,
  confirmText = "Delete",
  cancelText = "Cancel",
  isLoading = false,
  onConfirm,
  onCancel,
}: DeleteConfirmationModalProps) {
  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onCancel}
        className={`fixed inset-0 bg-black/50 z-50 transition-opacity duration-300 ${isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      />

      {/* Modal */}
      <div
        className={`fixed inset-0 z-50 flex items-center justify-center p-4 transition-all duration-300 ${isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
      >
        <div className="bg-white rounded-xl shadow-2xl w-auto overflow-hidden transform transition-transform duration-300">
          {/* Content */}
          <div className="px-8 py-8 flex flex-col items-center gap-4">
            {/* Icon */}
            <div className="flex items-center justify-center">
              <DeleteWarningIcon />
            </div>

            {/* Title */}
            <h2 className="font-inter font-bold text-2xl text-[#121212] text-center leading-7">
              {title}
            </h2>

            {/* Message */}
            <p className="font-inter font-normal text-[15px] text-[#666F77] text-center leading-6">
              Are you sure you want to delete this teacher? This action cannot be undone.
            </p>
          </div>

          {/* Divider */}
          <div className="h-px bg-[#E5E7EB]" />

          {/* Actions */}
          <div className="flex gap-3 px-6 py-4 sm:px-8 sm:py-5 bg-[#F9FAFB]">
            <button
              onClick={onCancel}
              disabled={isLoading}
              className="flex-1 px-4 py-3 rounded-lg border border-[#D1D5DB] bg-white font-inter font-semibold text-sm text-[#374151] hover:bg-[#F3F4F6] active:bg-[#E5E7EB] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {cancelText}
            </button>
            <button
              onClick={onConfirm}
              disabled={isLoading}
              className="text-[#fff] flex-1 px-4 py-3 rounded-lg bg-[#E02C2C] font-inter font-semibold text-sm hover:bg-[#CC2424] active:bg-[#B81D1D] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shadow-sm hover:shadow-md"
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Deleting...
                </span>
              ) : (
                confirmText
              )}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Teachers Tab Component ───────────────────────────────────────────────────

const TEACHER_SEARCH_DEBOUNCE_MS = 400;

function TeachersTab({
  schoolId,
  listState,
  onListStateChange,
}: {
  schoolId: string;
  listState: TeacherListState;
  onListStateChange: (patch: Partial<TeacherListState>) => void;
}) {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const {
    page: currentPage,
    pageSize: teachersPerPage,
    search: appliedSearch,
    risk: riskFilter,
    status: statusFilter,
  } = listState;
  const [searchInput, setSearchInput] = useState(appliedSearch);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editSidebarOpen, setEditSidebarOpen] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState<Teacher | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [totalTeachers, setTotalTeachers] = useState(0);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [teacherToDelete, setTeacherToDelete] = useState<number | null>(null);
  const [deletingTeacherId, setDeletingTeacherId] = useState<number | null>(null);
  const [isFirstLoadT, setIsFirstLoadT] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    // Aborting ignores a slower, older response so it can't overwrite newer
    // search results.
    const controller = new AbortController();

    const fetchTeachers = async () => {
      try {
        if(isFirstLoadT){
          setLoading(true);
        } else {
          setRefreshing(true);
        }
        const params = new URLSearchParams({
          school_id: schoolId,
          page: currentPage.toString(),
          limit: teachersPerPage.toString(),
          search: appliedSearch,
          risk: riskFilter === "All" ? "" : riskFilter,
          status: statusFilter === "All" ? "" : statusFilter,
        });

        const response = await fetch(`/api/teachers?${params}`, { signal: controller.signal });

        if (!response.ok) {
          throw new Error("Failed to fetch teachers");
        }

        const data = await response.json();
       
        if (!data.success) {
          throw new Error(data.message || "Failed to fetch teachers");
        }

        // The requested page no longer exists (a deleted last row, a changed
        // search): go to the last valid page instead of showing an empty one.
        if (data.pagination.total > 0 && currentPage > data.pagination.totalPages) {
          onListStateChange({ page: clampPage(currentPage, data.pagination.totalPages) });
          return;
        }

        setTeachers(data.teachers);
        setTotalTeachers(data.pagination.total);

        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error("Error fetching teachers:", err);
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
          setIsFirstLoadT(false);
        }
      }
    };

    if (schoolId) {
      fetchTeachers();
    }
    return () => controller.abort();
    // onListStateChange is a stable setter wrapper owned by the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolId, currentPage, teachersPerPage, appliedSearch, riskFilter, statusFilter, refreshTrigger]);

  // Changing a filter or the page size resets to page 1 (same rule on all
  // three lists), since the old page number may not exist any more.
  const handleFilterChange = (patch: Partial<TeacherListState>) =>
    onListStateChange({ ...patch, page: 1 });

  const applySearch = (value: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const next = value.trim();
    if (next !== appliedSearch) handleFilterChange({ search: next });
  };

  const handleSearchInput = (value: string) => {
    setSearchInput(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // Debounced: one request after typing pauses, not one per keystroke.
    searchTimer.current = setTimeout(() => applySearch(value), TEACHER_SEARCH_DEBOUNCE_MS);
  };

  const clearSearch = () => {
    setSearchInput("");
    applySearch("");
  };

  useEffect(() => () => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
  }, []);

  const startItem = totalTeachers === 0 ? 0 : (currentPage - 1) * teachersPerPage + 1;
  const endItem = Math.min(currentPage * teachersPerPage, totalTeachers);

  const handleTeacherAdded = (addedCount: number) => {
    if (addedCount === 1) {
      toast.success("Teacher created successfully");
    } else if (addedCount > 1) {
      toast.success(`${addedCount} teachers created successfully`);
    } else {
      toast.error("No new teachers were added");
      return;
    }
    setRefreshTrigger((prev) => prev + 1);
  };

  const handleEditTeacher = (teacher: Teacher) => {
    setSelectedTeacher(teacher);
    setEditSidebarOpen(true);
  };

  const handleTeacherUpdated = () => {
    toast.success("Teacher updated successfully");
    setEditSidebarOpen(false);
    setSelectedTeacher(null);
    setRefreshTrigger((prev) => prev + 1);
  };



  const handleDeleteClick = (teacherId: number) => {
    setTeacherToDelete(teacherId);
    setDeleteModalOpen(true);
  };


  const handleConfirmDelete = async () => {
    if (teacherToDelete === null) {
      return;
    }

    try {
      setDeletingTeacherId(teacherToDelete);
      const response = await fetch(`/api/teachers/${teacherToDelete}`, {
        method: "DELETE",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        toast.error(data.message || "Failed to delete teacher");
        throw new Error(data.message || "Failed to delete teacher");
      }
      toast.success("Teacher deleted successfully");

      if (endItem == startItem && currentPage != 1) {
        onListStateChange({ page: currentPage - 1 });
      }
      setRefreshTrigger((prev) => prev + 1);
      setDeleteModalOpen(false);
      setTeacherToDelete(null);
    } catch (err) {
      console.error("Error deleting teacher:", err);
      toast.error(err instanceof Error ? err.message : "Failed to delete teacher");
    } finally {
      setDeletingTeacherId(null);
    }
  };

  
  const handleCancelDelete = () => {
    setDeleteModalOpen(false);
    setTeacherToDelete(null);
  };

  return (
    <div className="bg-white rounded-lg overflow-hidden">
      <AddTeacherSidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        schoolId={schoolId}
        onTeacherAdded={handleTeacherAdded}
      />
      <EditTeacherSidebar
        isOpen={editSidebarOpen}
        onClose={() => {
          setEditSidebarOpen(false);
          setSelectedTeacher(null);
        }}
        teacher={selectedTeacher}
        onTeacherUpdated={handleTeacherUpdated}
      />
      <DeleteConfirmationModal
        isOpen={deleteModalOpen}
        title="Delete Teacher"
       
        confirmText="Delete"
        cancelText="Cancel"
        isLoading={deletingTeacherId !== null}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
      />

      {/* Tab header */}
      <div className="flex flex-row items-center justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-0">
        <h3 className="font-outfit font-medium text-lg sm:text-2xl text-[#121212]">Teachers</h3>
        <div className="flex items-center gap-3 sm:gap-4">
          {/* {schoolId === "15680" && (
            <Link
              href="/admin/teachers/import"
              className="font-outfit font-normal text-sm sm:text-[16px] text-[#0171F9] hover:underline whitespace-nowrap"
            >
              Import CSV
            </Link>
          )} */}
          <button
            onClick={() => setSidebarOpen(true)}
            className="flex items-center gap-1 cursor-pointer hover:opacity-80 transition-opacity whitespace-nowrap"
          >
            <AddCircleIcon />
            <span className="font-outfit font-normal text-sm sm:text-[16px] text-[#0171F9]">Add New</span>
          </button>
        </div>
      </div>

      {loading ? (
        <TeacherTableSkeleton />
      ) : error ? (
        <div className="px-4 sm:px-6 py-8 text-center text-[#E02C2C]">
          {error}
        </div>
      ) : (
        <>
          {/* Teacher search (always scoped to this school by the API's school_id filter) */}
          <div className="px-4 pt-3">
            <div className="w-full max-w-[540px] flex items-center gap-2 h-10 sm:h-11 px-3 sm:px-4 rounded-[14px] border border-[#EBEBF0] bg-[#FBFBFC] focus-within:ring-2 focus-within:ring-[#0171F9]">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => handleSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applySearch(searchInput);
                }}
                placeholder="Search teachers by name"
                aria-label="Search teachers by name"
                maxLength={100}
                className="flex-1 min-w-0 bg-transparent outline-none font-inter font-medium text-sm sm:text-[15px] text-[#323152] placeholder:text-[#323152] placeholder:opacity-50"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear teacher search"
                  className="flex-shrink-0 w-6 h-6 flex items-center justify-center rounded-full text-[#6F6C70] hover:bg-gray-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9]"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-row sm:items-center gap-2 sm:gap-3 px-4 py-3 flex-wrap">
            {/* Risk filter */}
            <div className="relative">

              <select
                value={riskFilter}
                aria-label="Filter teachers by risk"
                onChange={(e) => handleFilterChange({ risk: e.target.value as "All" | TeacherRisk })}
                className="appearance-none flex items-center gap-2.5 pl-9 pr-8 py-[11px] rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-sm text-[#121212] opacity-80 cursor-pointer outline-none"
              >
                <option value="All">Risk: All</option>
                <option value="High">Risk: High</option>
                <option value="Medium">Risk: Medium</option>
                <option value="Low">Risk: Low</option>
              </select>
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">
                <SentimentSmileIcon />
              </span>
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                <ChevronDownSmallIcon />
              </span>
            </div>

            {/* Status filter */}
            <div className="relative">
              <select
                value={statusFilter}
                aria-label="Filter teachers by status"
                onChange={(e) => handleFilterChange({ status: e.target.value })}
                className="appearance-none flex items-center gap-2.5 pl-9 pr-8 py-[11px] rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-sm text-[#121212] opacity-80 cursor-pointer outline-none"
              >
                <option value="All">Status: All</option>
                <option value="Active">Status: Active</option>
                <option value="Inactive">Status: Inactive</option>
              </select>
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">
                <FilterFunnelIcon />
              </span>
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                <ChevronDownSmallIcon />
              </span>
            </div>
            <div className="w-full sm:w-auto sm:ml-auto">
              <PaginationControls
              page={currentPage}
              pageSize={teachersPerPage}
              total={totalTeachers}
              onPageChange={(page) => onListStateChange({ page })}
              onPageSizeChange={(size) => onListStateChange({ pageSize: size, page: 1 })}
              />
            </div>
          </div>

          {/* Table */}
          <div className={`overflow-x-auto transition-opacity ${refreshing ? "opacity-60" : ""}`} aria-busy={refreshing}>
            <table className="w-full min-w-max">
              <thead>
                <tr className="border-y border-[#E5E7EB] bg-white">
                  <th className="text-left px-2 sm:px-3 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Teacher</th>
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Reports</th>
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Avg Rating</th>
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Risk</th>
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Status</th>
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-3.5 font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase tracking-wide">Actions</th>
                </tr>
              </thead>
              <tbody>
                {teachers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 sm:px-5 py-8 sm:py-10 text-center font-inter text-[12px] sm:text-sm text-[#6F6C70]">
                      {appliedSearch
                        ? `No teachers at this school match "${appliedSearch}".`
                        : "No teachers found."}
                    </td>
                  </tr>
                ) : (
                  teachers.map((teacher) => {
                    const risk = teacherRiskStyles[teacher.risk];
                    return (
                      <tr key={teacher.id} className="border-b border-[#F2F4F7] hover:bg-[#F8FAFF] transition-colors">
                        {/* Name */}
                        <td className="px-2 sm:px-3 py-3 sm:py-[17.5px]">
                          <span className="font-inter font-normal text-[12px] sm:text-[13px] text-[#030711] leading-5">
                            {teacher.name}
                          </span>
                        </td>
                        {/* Reports */}
                        <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                          <span className="font-inter font-normal text-[12px] sm:text-[13px] text-[#030711] ">
                            {teacher.total_reports || 0}
                          </span>
                        </td>
                        {/* Avg Rating */}
                        <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                          <span className="font-inter font-normal text-[12px] sm:text-[13px] text-[#030711]">
                            {teacher.total_reports > 0 ? <>{hasNewRatings(teacher) ? formatAggregateRating(aggregateRatingValue(teacher)) : (Number(teacher.avg_rating) ? formatAggregateRating(teacher.avg_rating) : Number(teacher.avg_rating))}<span className="text-[#9CA3AF]">/5</span></> : "N/A"}
                          </span>
                          {earlierReviewsText(teacher, "teacher") && (
                            <span className="block font-inter font-normal text-[10px] sm:text-[11px] text-[#6F6C70] whitespace-normal max-w-[220px]">
                              {earlierReviewsText(teacher, "teacher")}
                            </span>
                          )}
                        </td>
                        {/* Risk badge */}
                        {teacher.total_reports > 0 ? <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                          <span className={`inline-flex items-center justify-center px-2 sm:px-2.5 py-1 rounded-md font-inter font-medium text-[10px] sm:text-xs ${risk?.bg} ${risk?.text}`}>
                            {teacher.risk}
                          </span>
                        </td>
                          :
                          <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                            <span className={`inline-flex items-center justify-center px-2 sm:px-2.5 py-1 rounded-md font-inter font-medium text-[10px] sm:text-xs bg-[#F6F6F6] text-[#030711]`}>
                              Not sure
                            </span>
                          </td>
                        }
                        {/* Status */}
                        <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                          <span className="inline-flex items-center px-2 sm:px-2.5 py-1 rounded-md border border-[#EFF0F2] bg-[#F6F6F6] font-inter font-normal text-[11px] sm:text-xs text-[#030711]">
                            {teacher.status == "1" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        {/* Actions */}
                        <td className="flex gap-2 px-2 sm:px-5 py-3 sm:py-[17.5px] whitespace-nowrap">
                          <button
                            onClick={() => handleEditTeacher(teacher)}
                            className="flex items-center justify-center h-8 w-8 sm:h-9 sm:w-9 rounded-md border border-[#EFF0F2] bg-white hover:bg-gray-50 transition-colors cursor-pointer" title="Edit"
                          >
                            <EditIcon />
                          </button>
                          <button
                            onClick={() => handleDeleteClick(teacher.id)}
                            className="flex items-center justify-center h-8 w-8 sm:h-9 sm:w-9 rounded-md border border-[#EFF0F2] bg-white hover:bg-gray-50 transition-colors cursor-pointer" title="Delete"
                          >
                            <TrashIcon />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <Pagination
            label="Teachers pagination"
            page={currentPage}
            pageSize={teachersPerPage}
            total={totalTeachers}
            onPageChange={(page) => onListStateChange({ page })}
          />
        </>
      )}
    </div>
  );
}

export default TeachersTab;
