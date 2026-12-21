import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";

// Shared by the School Details page and its lazily loaded Teachers tab. Kept in
// a module of its own so the page can use the initial list state without
// pulling the whole Teachers tab into its first load.

export type TeacherRisk = "High" | "Medium" | "Low";

// The Teachers list's page, page size, search and filters live in the parent
// page so they survive switching to the Reports tab and back.
export interface TeacherListState {
  page: number;
  pageSize: number;
  search: string;
  risk: "All" | TeacherRisk;
  status: "All" | string;
}

export const INITIAL_TEACHER_LIST_STATE: TeacherListState = {
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  search: "",
  risk: "All",
  status: "All",
};
