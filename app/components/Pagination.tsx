"use client";

import { useId, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@/lib/icons";
import {
  PAGE_SIZE_OPTIONS,
  formatRangeSummary,
  getPageItems,
  getTotalPages,
  parseGoToPage,
  type PageItem,
} from "@/lib/pagination";

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  // Names the control group for screen readers, e.g. "Schools pagination".
  label: string;
  disabled?: boolean;
}

const BASE_BTN =
  "h-8 sm:h-[38px] min-w-8 sm:min-w-[38px] px-2 flex items-center justify-center rounded-lg border font-inter text-[13px] sm:text-[15px] font-medium leading-none tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9]";
// Colours live in the variants (never in BASE_BTN) so two conflicting bg/text
// utilities are never on one element; that clash made the active page blank.
const IDLE_BTN = "border-[#E5E7EB] bg-white text-[#323152]";
const ACTIVE_BTN = "border-[#0171F9] bg-[#0171F9] text-white font-semibold cursor-default";
const ENABLED_BTN = `${IDLE_BTN} cursor-pointer hover:bg-gray-50`;
const DISABLED_BTN = `${IDLE_BTN} opacity-40 cursor-not-allowed`;

function PageNumbers({
  items,
  page,
  disabled,
  onPageChange,
  className,
}: {
  items: PageItem[];
  page: number;
  disabled?: boolean;
  onPageChange: (p: number) => void;
  className: string;
}) {
  return (
    <ul className={`${className} items-center gap-1 sm:gap-2 list-none m-0 p-0`}>
      {items.map((item) =>
        typeof item === "number" ? (
          <li key={item}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => item !== page && onPageChange(item)}
              aria-label={`Page ${item}`}
              aria-current={item === page ? "page" : undefined}
              className={`${BASE_BTN} ${
                item === page
                  ? ACTIVE_BTN
                  : disabled
                    ? DISABLED_BTN
                    : ENABLED_BTN
              }`}
            >
              {item.toLocaleString("en-US")}
            </button>
          </li>
        ) : (
          <li key={item} aria-hidden="true" className="h-8 sm:h-[38px] min-w-6 flex items-end justify-center pb-1.5 text-[#6F6C70] text-[15px] select-none">
            …
          </li>
        )
      )}
    </ul>
  );
}

// First / Previous / page window / Next / Last and a "Showing X–Y of Z" summary.
// Go to page and rows per page are in PaginationControls. Purely presentational: the owner
// holds page and pageSize and fetches the data.
export default function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  label,
  disabled = false,
  centered = false,
}: Omit<PaginationProps, "onPageSizeChange"> & {
  // Page buttons only, centred, with no border, padding or visible "Showing"
  // text (the summary is still announced to screen readers). Used by the
  // public browse pages; the admin lists keep the default.
  centered?: boolean;
}) {
  const totalPages = getTotalPages(total, pageSize);
  const current = totalPages === 0 ? 1 : Math.min(Math.max(1, page), totalPages);
  const atFirst = current <= 1;
  const atLast = totalPages === 0 || current >= totalPages;
  const go = (target: number) => {
    if (disabled || target < 1 || target > totalPages || target === current) return;
    onPageChange(target);
  };

  const navBtn = (isDisabled: boolean) =>
    `${BASE_BTN} ${isDisabled || disabled ? DISABLED_BTN : ENABLED_BTN}`;

  return (
    <nav
      aria-label={label}
      className={centered ? "flex flex-col" : "flex flex-col gap-3 px-4 sm:px-5 py-4 border-t border-[#E5E7EB]"}
    >
      <div className={centered ? "flex justify-center" : "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"}>
        <p
          role="status"
          aria-live="polite"
          className={centered ? "sr-only" : "font-inter font-normal text-xs sm:text-sm text-[#6F6C70] m-0 h-8 sm:h-9 flex items-center"}
        >
          {formatRangeSummary(current, pageSize, total)}
        </p>

        <div className={`flex flex-wrap items-center gap-1 sm:gap-2 ${centered ? "justify-center" : ""}`}>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={disabled || atFirst}
            aria-label="First page"
            className={navBtn(atFirst)}
          >
            First
          </button>
          <button
            type="button"
            onClick={() => go(current - 1)}
            disabled={disabled || atFirst}
            aria-label="Previous page"
            className={navBtn(atFirst)}
          >
            <ChevronLeftIcon />
          </button>

          <PageNumbers
            items={getPageItems(current, totalPages, 2)}
            page={current}
            disabled={disabled}
            onPageChange={go}
            className="hidden sm:flex"
          />
          <PageNumbers
            items={getPageItems(current, totalPages, 1)}
            page={current}
            disabled={disabled}
            onPageChange={go}
            className="flex sm:hidden"
          />

          <button
            type="button"
            onClick={() => go(current + 1)}
            disabled={disabled || atLast}
            aria-label="Next page"
            className={navBtn(atLast)}
          >
            <ChevronRightIcon />
          </button>
          <button
            type="button"
            onClick={() => go(totalPages)}
            disabled={disabled || atLast}
            aria-label="Last page"
            className={navBtn(atLast)}
          >
            Last
          </button>
        </div>
      </div>

    </nav>
  );
}

// Go to page + rows per page. Rendered above the table by the owner so it is
// visible without scrolling to the bottom of a long list.
export function PaginationControls({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
}: Omit<PaginationProps, "label">) {
  const uid = useId();
  const totalPages = getTotalPages(total, pageSize);
  const current = totalPages === 0 ? 1 : Math.min(Math.max(1, page), totalPages);
  const [jump, setJump] = useState("");
  // Tied to the page count it was raised for, so a message about a range that
  // no longer applies (list changed) stops showing by itself.
  const [jumpFailure, setJumpFailure] = useState<{ message: string; totalPages: number } | null>(null);
  const jumpError = jumpFailure && jumpFailure.totalPages === totalPages ? jumpFailure.message : null;
  const setJumpError = (message: string | null) =>
    setJumpFailure(message ? { message, totalPages } : null);

  const go = (target: number) => {
    if (disabled || target < 1 || target > totalPages || target === current) return;
    onPageChange(target);
  };

  const submitJump = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    const result = parseGoToPage(jump, totalPages);
    if (!result.ok) {
      setJumpError(result.message);
      return;
    }
    setJumpError(null);
    setJump("");
    go(result.page);
  };

  return (
      <div className="flex flex-wrap items-center sm:justify-end gap-x-4 gap-y-2">
        <form onSubmit={submitJump} className="flex flex-col gap-1" noValidate>
          <div className="flex items-center gap-2">
            <label htmlFor={`${uid}-goto`} className="font-inter text-xs sm:text-sm text-[#6F6C70] whitespace-nowrap">
              Go to page
            </label>
            <input
              id={`${uid}-goto`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={jump}
              disabled={disabled || totalPages <= 1}
              onChange={(e) => {
                setJump(e.target.value);
                if (jumpError) setJumpError(null);
              }}
              aria-invalid={jumpError ? true : undefined}
              aria-describedby={jumpError ? `${uid}-goto-error` : undefined}
              placeholder={totalPages > 1 ? `1–${totalPages.toLocaleString("en-US")}` : ""}
              className="w-20 sm:w-24 h-8 sm:h-9 px-2 rounded-lg border border-[#E5E7EB] bg-white font-inter text-xs sm:text-sm text-[#323152] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9] disabled:opacity-40 disabled:cursor-not-allowed"
            />
            <button
              type="submit"
              disabled={disabled || totalPages <= 1}
              className={`h-8 sm:h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white font-inter text-xs sm:text-sm text-[#323152] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9] ${
                disabled || totalPages <= 1 ? DISABLED_BTN : ENABLED_BTN
              }`}
            >
              Go
            </button>
          </div>
          {jumpError && (
            <p id={`${uid}-goto-error`} role="alert" className="font-inter text-xs text-[#E53E3E] m-0">
              {jumpError}
            </p>
          )}
        </form>

        <div className="flex items-center gap-2">
          <label htmlFor={`${uid}-size`} className="font-inter text-xs sm:text-sm text-[#6F6C70] whitespace-nowrap">
            Rows per page
          </label>
          <select
            id={`${uid}-size`}
            value={pageSize}
            disabled={disabled}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-8 sm:h-9 px-2 rounded-lg border border-[#E5E7EB] bg-white font-inter text-xs sm:text-sm text-[#323152] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0171F9] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>
  );
}
