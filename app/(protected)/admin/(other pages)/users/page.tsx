"use client";

import { DeleteWarningIcon } from "@/lib/icons";
import { useState, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { useDebounce } from "@/lib/useDebounce";
import { RoleFilterIcon, FilterValueLabel } from "@/app/components/FilterIcons";
import type { UserStats } from "@/lib/adminUserStats";
import { useRouter } from "next/navigation";
import { SkeletonTableRows } from "@/app/components/AdminSkeletons";
import Pagination from "@/app/components/Pagination";

type UserRole = "admin" | "guest_teacher" | "";

interface User {
  id: string;
  full_name: string;
  email: string;
  role: UserRole | null;
}

const ROLE_OPTIONS = [
  { value: "admin", label: "Super Admin" },
  { value: "guest_teacher", label: "Guest Teacher" },
] as const;

const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M8 3.99979C6.93913 3.99979 5.92172 4.42122 5.17157 5.17136C4.42143 5.92151 4 6.93892 4 7.99979C4 9.06066 4.42143 10.0781 5.17157 10.8282C5.92172 11.5784 6.93913 11.9998 8 11.9998C9.06087 11.9998 10.0783 11.5784 10.8284 10.8282C11.5786 10.0781 12 9.06066 12 7.99979C12 6.93892 11.5786 5.92151 10.8284 5.17136C10.0783 4.42122 9.06087 3.99979 8 3.99979ZM2 7.99979C1.99988 7.05549 2.22264 6.1245 2.65017 5.28253C3.0777 4.44056 3.69792 3.71139 4.4604 3.15432C5.22287 2.59724 6.10606 2.228 7.03815 2.07662C7.97023 1.92524 8.92488 1.996 9.82446 2.28314C10.724 2.57028 11.5432 3.06569 12.2152 3.72909C12.8872 4.39248 13.3931 5.20512 13.6919 6.10092C13.9906 6.99672 14.0737 7.95038 13.9343 8.88434C13.795 9.8183 13.4372 10.7062 12.89 11.4758L17.707 16.2928C17.8892 16.4814 17.99 16.734 17.9877 16.9962C17.9854 17.2584 17.8802 17.5092 17.6948 17.6946C17.5094 17.88 17.2586 17.9852 16.9964 17.9875C16.7342 17.9897 16.4816 17.8889 16.293 17.7068L11.477 12.8908C10.5794 13.5291 9.52335 13.9079 8.42468 13.9859C7.326 14.0639 6.22707 13.8379 5.2483 13.3328C4.26953 12.8276 3.44869 12.0628 2.87572 11.1221C2.30276 10.1815 1.99979 9.10122 2 7.99979Z"
      fill="#323152"
    />
  </svg>
);

const AddIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M9 11H4C3.71667 11 3.47934 10.904 3.288 10.712C3.09667 10.52 3.00067 10.2827 3 10C2.99934 9.71733 3.09534 9.48 3.288 9.288C3.48067 9.096 3.718 9 4 9H9V4C9 3.71667 9.096 3.47934 9.288 3.288C9.48 3.09667 9.71733 3.00067 10 3C10.2827 2.99934 10.5203 3.09534 10.713 3.288C10.9057 3.48067 11.0013 3.718 11 4V9H16C16.2833 9 16.521 9.096 16.713 9.288C16.905 9.48 17.0007 9.71733 17 10C16.9993 10.2827 16.9033 10.5203 16.712 10.713C16.5207 10.9057 16.2833 11.0013 16 11H11V16C11 16.2833 10.904 16.521 10.712 16.713C10.52 16.905 10.2827 17.0007 10 17C9.71733 16.9993 9.48 16.9033 9.288 16.712C9.096 16.5207 9 16.2833 9 16V11Z"
      fill="white"
    />
  </svg>
);

const CloseIcon = () => (
  <svg width="25" height="25" viewBox="0 0 34 34" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M17.0001 18.9835L10.0585 25.9251C9.79874 26.1849 9.46819 26.3147 9.0668 26.3147C8.66541 26.3147 8.33485 26.1849 8.07513 25.9251C7.81541 25.6654 7.68555 25.3349 7.68555 24.9335C7.68555 24.5321 7.81541 24.2015 8.07513 23.9418L15.0168 17.0001L8.07513 10.0585C7.81541 9.79874 7.68555 9.46819 7.68555 9.0668C7.68555 8.66541 7.81541 8.33485 8.07513 8.07513C8.33485 7.81541 8.66541 7.68555 9.0668 7.68555C9.46819 7.68555 9.79874 7.81541 10.0585 8.07513L17.0001 15.0168L23.9418 8.07513C24.2015 7.81541 24.5321 7.68555 24.9335 7.68555C25.3349 7.68555 25.6654 7.81541 25.9251 8.07513C26.1849 8.33485 26.3147 8.66541 26.3147 9.0668C26.3147 9.46819 26.1849 9.79874 25.9251 10.0585L18.9835 17.0001L25.9251 23.9418C26.1849 24.2015 26.3147 24.5321 26.3147 24.9335C26.3147 25.3349 26.1849 25.6654 25.9251 25.9251C25.6654 26.1849 25.3349 26.3147 24.9335 26.3147C24.5321 26.3147 24.2015 26.1849 23.9418 25.9251L17.0001 18.9835Z"
      fill="#212121"
    />
  </svg>
);

const ChevronDownIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M4 6l4 4 4-4" stroke="#121212" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);


type RoleFilter = "All" | "admin" | "guest_teacher";

// Users per page (the list has no page-size selector).
const USERS_PER_PAGE = 10;

export default function UsersRolesPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("All");
  // Global user counts (total / admins / guest teachers): independent of the
  // list's search, role filter and page; refreshed after create, edit and delete.
  const [stats, setStats] = useState<UserStats | null>(null);
  const [statsFailed, setStatsFailed] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [userName, setUserName] = useState("");
  const [emailAddress, setEmailAddress] = useState("");
  const [role, setRole] = useState<UserRole>("");
  const [savingRoleUserId, setSavingRoleUserId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});
  const [submitMessage, setSubmitMessage] = useState({ type: "", text: "" });
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; userId: string; userName: string }>({
    open: false,
    userId: "",
    userName: "",
  });
  const [isDeleting, setIsDeleting] = useState(false);
const [currentPage, setCurrentPage] = useState(1);
  const [totalUsers, setTotalUsers] = useState(0);
  const debouncedSearch = useDebounce(search, 1000);
  
  const fetchStats = async () => {
    try {
      const res = await fetch("/api/admin/users/stats", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.stats) throw new Error(data.message || "Failed to load user statistics");
      setStats(data.stats as UserStats);
      setStatsFailed(false);
    } catch (err) {
      console.error("Error fetching user statistics:", err);
      setStatsFailed(true);
    }
  };

  useEffect(() => {
    fetchStats();
  }, []);

   useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch]);

  // A new search always lands on page 1 (the effect above). When the admin was
  // on a later page, this effect would first fetch "new search, old page" and
  // then again once the page reset to 1. Skip that first, throw-away request:
  // the reset re-runs this effect with page 1 and fetches the right results.
  const fetchedSearch = useRef(debouncedSearch);
  useEffect(() => {
    if (debouncedSearch !== fetchedSearch.current) {
      fetchedSearch.current = debouncedSearch;
      if (currentPage !== 1) return;
    }
    fetchUsers();
  }, [currentPage, debouncedSearch, roleFilter]);

  // Only the newest users request may update the list: starting another one
  // (search, page, role filter, or a refresh after an edit) cancels the one in
  // flight, and leaving the page cancels it too.
  const usersRequest = useRef<AbortController | null>(null);
  useEffect(() => () => usersRequest.current?.abort(), []);

  const filtersActive = Boolean(search.trim() || roleFilter !== "All");
  const clearFilters = () => {
    setSearch("");
    setRoleFilter("All");
    setCurrentPage(1);
  };

  const fetchUsers = async (refresh = false) => {
    usersRequest.current?.abort();
    const controller = new AbortController();
    usersRequest.current = controller;
    try {
      if (refresh) {
        setIsLoading(true);
      }
	
	const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: String(USERS_PER_PAGE),
        ...(debouncedSearch && { search: debouncedSearch }),
        ...(roleFilter !== "All" && { role: roleFilter }),
      });
	  
      const response = await fetch(`/api/admin/users?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error("Failed to fetch users");
      const data = await response.json();
      setUsers(data.users || []);
      setTotalUsers(data.pagination.total || 0);
      setError("");
    } catch (err) {
      // A cancelled request is not an error; the request that replaced it
      // reports its own result and settles the loading state.
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "An error occurred");
      setUsers([]);
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  };

  const validateForm = (): boolean => {
    const errors: { [key: string]: string } = {};

    if (!userName.trim()) {
      errors.userName = "User name is required";
    }

    if (!emailAddress.trim()) {
      errors.email = "Email address is required";
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailAddress)) {
        errors.email = "Please enter a valid email address";
      }
    }

    if (!role) {
      errors.role = "Role is required";
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmitMessage({ type: "", text: "" });

      const method = editingUser ? "PUT" : "POST";
      const body = editingUser
        ? {
          id: editingUser.id,
          full_name: userName.trim(),
          email: emailAddress.trim(),
          role,
        }
        : {
          full_name: userName.trim(),
          email: emailAddress.trim(),
          role,
        };

      const response = await fetch("/api/admin/users", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!response.ok) {
        setSubmitMessage({ type: "error", text: data.error });
        return;
      }

      const successMessage = editingUser ? "User updated successfully" : "User created successfully";
      
      await fetchUsers();
      fetchStats();
      setIsSidebarOpen(false);
      toast.success(successMessage)
      setSubmitMessage({ type: "", text: "" });
      setUserName("");
      setEmailAddress("");
      setRole("");
      setValidationErrors({});
      setEditingUser(null);
      
    } catch (err) {
      setSubmitMessage({
        type: "error",
        text: err instanceof Error ? err.message : "An error occurred",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEditSidebar = (user: User) => {
    setEditingUser(user);
    setUserName(user.full_name);
    setEmailAddress(user.email);
    setRole((user.role as UserRole) || "");
    setValidationErrors({});
    setSubmitMessage({ type: "", text: "" });
    setIsSidebarOpen(true);
  };

  const openCreateSidebar = () => {
    setEditingUser(null);
    setUserName("");
    setEmailAddress("");
    setRole("");
    setValidationErrors({});
    setSubmitMessage({ type: "", text: "" });
    setIsSidebarOpen(true);
  };

  const closeSidebar = () => {
    setIsSidebarOpen(false);
    setEditingUser(null);
    setUserName("");
    setEmailAddress("");
    setRole("");
    setValidationErrors({});
    setSubmitMessage({ type: "", text: "" });
  };

  
  const openDeleteConfirm = (user: User) => {
    setDeleteConfirm({
      open: true,
      userId: user.id,
      userName: user.full_name,
    });
  };

  const closeDeleteConfirm = () => {
    setDeleteConfirm({ open: false, userId: "", userName: "" });
  };

  const handleDelete = async () => {
    try {
      setIsDeleting(true);

      const response = await fetch("/api/admin/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteConfirm.userId }),
      });

      if (!response.ok) {
        const data = await response.json();
        toast.error(data.error || "Failed to delete user");
        return;
      }

      toast.success("User deleted successfully");
      closeDeleteConfirm();
      await fetchUsers();
      fetchStats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setIsDeleting(false);
    }
  };

  const filtered = users.filter(
    (u) =>
      u.full_name.toLowerCase().includes(search.toLowerCase()) ||
      u.email.toLowerCase().includes(search.toLowerCase())
  );


  return (
    <div className="flex flex-1 overflow-hidden relative">
      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        {/* Page header */}
        <div className="flex flex-row items-center justify-between gap-3 sm:gap-0 mb-4 sm:mb-6">
          <h1 className="font-outfit font-semibold text-2xl sm:text-3xl  text-[#121212] leading-5">
            Users & Roles
          </h1>
          <button
            onClick={openCreateSidebar}
            className="flex cursor-pointer items-center gap-1.5 px-3 sm:px-[17px] py-2 sm:py-3 rounded-lg bg-[#0171F9] text-white font-inter font-semibold text-sm sm:text-base leading-6 shadow-sm hover:bg-[#0562d8] transition-colors whitespace-nowrap"
          >
            <AddIcon />
            Add User
          </button>
        </div>

        {/* User statistics (global: not affected by the search or filter below) */}
        <section aria-label="User statistics" className="mb-4 sm:mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            {[
              { label: "Total users", value: stats?.total, color: "text-[#121212]" },
              { label: "Guest teachers", value: stats?.guestTeachers, color: "text-[#10B981]" },
              { label: "Admins", value: stats?.admins, color: "text-[#0171F9]" },
            ].map((item) => (
              <div key={item.label} className="bg-white rounded-lg px-4 py-3 sm:px-5 sm:py-4">
                <p className="font-inter text-xs sm:text-sm text-[#6F6C70]">{item.label}</p>
                <p className={`font-outfit font-semibold text-2xl sm:text-3xl mt-1 ${item.color}`}>
                  {item.value === undefined ? "—" : item.value.toLocaleString("en-US")}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-2 font-inter text-xs text-[#6F6C70]">
            Counts cover all users and do not change with the search or filter below.
            {stats && stats.other > 0 ? ` ${stats.other.toLocaleString("en-US")} user(s) have no Admin or Guest Teacher role.` : ""}
          </p>
          {statsFailed && (
            <p role="alert" className="mt-1 font-inter text-xs text-[#E53E3E]">
              User statistics could not be loaded{stats ? "; the figures shown may be out of date" : ""}.
            </p>
          )}
        </section>

        {/* Table card */}
        <div className="bg-white rounded-lg overflow-hidden">
          {/* Search + filters */}
          <div className="px-4 py-4 border-b border-[#E5E7EB]">
            <div className="flex flex-wrap sm:flex-nowrap items-start gap-2 sm:gap-3">
              <div className="flex items-center gap-2.5 w-full min-w-0 max-w-[540px] h-10 sm:h-11 px-3 sm:px-4 rounded-lg border border-[#E5E7EB] bg-white">
                <SearchIcon />
                <input
                  type="text"
                  placeholder="Search"
                  value={search}
                  aria-label="Search users"
                  onChange={(e) => setSearch(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent outline-none font-inter font-medium text-sm sm:text-[15px] text-[#323152] placeholder:text-[#323152] placeholder:opacity-50 leading-[150%]"
                />
              </div>
              <div className="relative flex-1 sm:flex-none">
                <select
                  value={roleFilter}
                  aria-label="Filter by role"
                  onChange={(e) => {
                    setRoleFilter(e.target.value as RoleFilter);
                    setCurrentPage(1);
                  }}
                  className="w-full appearance-none pl-9 sm:pl-10 pr-7 sm:pr-8 h-10 sm:h-11 rounded-[10px] border border-[rgba(178,178,178,0.20)] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-transparent [&_option]:text-[#121212] [&_optgroup]:text-[#121212] cursor-pointer outline-none"
                >
                  <option value="All">All</option>
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
                <FilterValueLabel name="Role" label={roleFilter === "All" ? "All" : ROLE_OPTIONS.find((r) => r.value === roleFilter)?.label ?? roleFilter} labels={["All", ...ROLE_OPTIONS.map((r) => r.label)]} />
                <span className="pointer-events-none absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2"><RoleFilterIcon /></span>
                <span className="pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2"><ChevronDownIcon /></span>
              </div>
              {/* Next to the search box; always rendered (hidden when no filter is active) so nothing shifts. */}
              <button
                type="button"
                onClick={clearFilters}
                className={`items-center justify-center gap-1.5 shrink-0 px-3 h-10 sm:h-11 rounded-[10px] border border-[#BFD9FB] bg-[#EFF6FF] font-inter font-medium text-xs sm:text-sm text-[#0171F9] whitespace-nowrap cursor-pointer outline-none hover:bg-[#DFEEFF] focus-visible:ring-2 focus-visible:ring-[#0171F9] ${filtersActive ? "inline-flex" : "hidden sm:inline-flex sm:invisible"}`}
                disabled={!filtersActive}
                tabIndex={filtersActive ? 0 : -1}
                aria-hidden={!filtersActive}
              >
                <span aria-hidden="true">×</span>
                Clear filters
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-max">
              <thead>
                <tr className="border-y border-[#E5E7EB] bg-white">
                  <th className="text-left px-2 sm:px-5 py-2.5 sm:py-[14px] font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase whitespace-nowrap">
                    User Name
                  </th>
                  <th className="text-left px-2 sm:px-3 py-2.5 sm:py-[14px] font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase whitespace-nowrap">
                    Email
                  </th>

                  <th className="text-left px-2 sm:px-3 py-2.5 sm:py-[14px] font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase whitespace-nowrap">
                    Role
                  </th>

                  <th className="text-left px-2 sm:px-3 py-2.5 sm:py-[14px] font-inter font-medium text-[12px] sm:text-sm text-[#6F6C70] uppercase whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {isLoading && (
                  <>
                    <tr className="sr-only">
                      <td colSpan={4} role="status">Loading users...</td>
                    </tr>
                    <SkeletonTableRows columns={4} rows={8} />
                  </>
                )}

                {error && !isLoading && (
                  <tr>
                    <td colSpan={4} className="px-4 sm:px-5 py-8 sm:py-10 text-center font-inter text-xs sm:text-sm text-red-600">
                      Error: {error}
                    </td>
                  </tr>
                )}

                {!isLoading && !error && filtered.map((user) => (
                  <tr key={user.id} className="border-b border-[#F2F4F7] hover:bg-[#FAFAFA] transition-colors">
                    <td className="px-2 sm:px-5 py-3 sm:py-[17.5px] align-middle">
                      <span className="font-inter font-normal text-[12px] sm:text-[14px] text-[#030711] leading-5">
                        {user.full_name}
                      </span>
                    </td>
                    <td className="px-2 sm:px-3 py-3 sm:py-[17.5px] align-middle">
                      <span className="font-inter font-normal text-[11px] sm:text-[14px] text-[#030711] leading-5">
                        {user.email}
                      </span>
                    </td>
                    <td className="px-2 sm:px-3 py-3 sm:py-[17.5px] align-middle">

                    <span className="font-inter font-normal text-[12px] sm:text-[14px] text-[#030711] leading-5">
                        {
                          !user.role
                            ? "No role"
                            : ROLE_OPTIONS.find(
                                (role) => role.value === user.role
                              )?.label
                        }
                      </span>
                      {/* <select
                        value={user.role || ""}
                        disabled={savingRoleUserId === user.id}
                        onChange={(e) =>
                          handleRoleChange(user, e.target.value as UserRole)
                        }
                        className="min-w-[140px] appearance-none pl-3 pr-8 py-1.5 sm:py-2 rounded-lg border border-[#E5E7EB] bg-[#FAFCFF] font-inter text-xs sm:text-sm text-[#030711] outline-none focus:ring-2 focus:ring-[#0171F9]/30 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        aria-label={`Role for ${user.full_name}`}
                      >
                        {!user.role && (
                          <option value="" disabled>
                            No role
                          </option>
                        )}
                        {ROLE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select> */}
                    </td>
                    <td className="px-2 sm:px-3 py-3 sm:py-[17.5px] align-middle">
                      <div className="flex items-center gap-1 sm:gap-2">
                       
                        <button
                          onClick={() => openEditSidebar(user)}
                          role="button"
                          className="cursor-pointer px-2 sm:px-4 py-1 sm:py-1.5 rounded border border-[#E5E7EB] bg-white font-inter font-normal text-xs sm:text-[14px] text-[#030711] hover:bg-gray-50 transition-colors whitespace-nowrap"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => openDeleteConfirm(user)}
                          role="button"
                          className="cursor-pointer px-2 sm:px-4 py-1 sm:py-1.5 rounded border border-[#E5E7EB] bg-white font-inter font-normal text-xs sm:text-[14px] text-[#030711] hover:bg-gray-50 transition-colors whitespace-nowrap"
                        >
                          Delete
                        </button>
                         {user.role === "guest_teacher" && (
                          <button
                            onClick={() => router.push(`/admin/users/${user.id}/school-access`)}
                            role="button"
                            className="cursor-pointer px-2 sm:px-4 py-1 sm:py-1.5 rounded border border-[#0171F9] bg-white font-inter font-normal text-xs sm:text-[14px] text-[#0171F9] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap"
                          >
                            Manage School Access
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}

                {!isLoading && !error && filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 sm:px-5 py-8 sm:py-10 text-center font-inter text-xs sm:text-sm text-[#6F6C70]">
                      No users found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
	          {/* Pagination */}
          {!isLoading && !error && (
            <Pagination
              page={currentPage}
              pageSize={USERS_PER_PAGE}
              total={totalUsers}
              onPageChange={setCurrentPage}
              label="Users pagination"
              disabled={isLoading}
            />
          )}
        </div>
      </main>

      {/* Delete Confirmation Modal */}
      <div
        className={`fixed inset-0 z-50 flex items-center justify-center p-4 transition-all duration-300 ${deleteConfirm.open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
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
              Delete User?
            </h2>

            {/* Message */}
            <p className="font-inter font-normal text-[15px] text-[#666F77] text-center leading-6">
              Are you sure you want to delete <span className="font-semibold text-[#212121]">{deleteConfirm.userName}</span>? This action cannot be undone.
            </p>
          </div>

          {/* Divider */}
          <div className="h-px bg-[#E5E7EB]" />

          {/* Actions */}
          <div className="flex gap-3 px-6 py-4 sm:px-8 sm:py-5 bg-[#F9FAFB]">
            <button
              onClick={closeDeleteConfirm}
              disabled={isDeleting}
              className="flex-1 px-4 py-3 rounded-lg border border-[#D1D5DB] bg-white font-inter font-semibold text-sm text-[#374151] hover:bg-[#F3F4F6] active:bg-[#E5E7EB] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
            <button
              onClick={handleDelete}
              disabled={isDeleting}
              className="text-[#fff] flex-1 px-4 py-3 rounded-lg bg-[#E02C2C] font-inter font-semibold text-sm hover:bg-[#CC2424] active:bg-[#B81D1D] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shadow-sm hover:shadow-md"
            >
              {isDeleting ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Deleting...
                </span>
              ) : "Delete"}
            </button>
          </div>
        </div>
      </div>




      {/* Backdrop overlay */}
      {(isSidebarOpen || deleteConfirm.open) && (
        <div
          className="fixed inset-0 bg-black/40 z-40"
          onClick={() => {
            if (isSidebarOpen) closeSidebar();
            if (deleteConfirm.open) closeDeleteConfirm();
          }}
        />
      )}

      {/* Add/Edit User right sidebar */}
      <aside
        className={`fixed top-0 right-0 h-full w-full sm:max-w-[524px] bg-white z-50 shadow-2xl transform transition-transform duration-300 ease-in-out ${isSidebarOpen ? "translate-x-0" : "translate-x-full"
          }`}
      >
        {/* Sidebar header */}
        <div className="flex items-center justify-between px-4 sm:px-6 pt-6 pb-6 sm:pb-6">
          <h2 className="font-inter font-semibold text-xl sm:text-[25px] text-[#212121] leading-6">
            {editingUser ? "Edit User" : "Add User"}
          </h2>
          <button
            onClick={closeSidebar}
            className="cursor-pointer flex items-center justify-center hover:opacity-70 transition-opacity flex-shrink-0"
            aria-label="Close sidebar"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="h-px bg-black/10 mx-0" />

        {/* Form fields */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:gap-4 px-4 sm:px-6 pt-6 sm:pt-8">
          {/* Success message */}
          {submitMessage.type === "success" && (
            <div className="px-3 py-2 rounded-lg bg-green-50 border border-green-200">
              <p className="font-inter font-medium text-sm text-green-700">{submitMessage.text}</p>
            </div>
          )}

          {/* Error message */}
          {submitMessage.type === "error" && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200">
              <p className="font-inter font-medium text-sm text-red-700">{submitMessage.text}</p>
            </div>
          )}

          {/* User Name field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
              User Name
            </label>
            <input
              type="text"
              placeholder="Enter User Name"
              value={userName}
              onChange={(e) => {
                setUserName(e.target.value);
                if (validationErrors.userName) {
                  setValidationErrors({ ...validationErrors, userName: "" });
                }
              }}
              className={`h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 transition ${validationErrors.userName
                ? "focus:ring-red-500/30 border border-red-300"
                : "focus:ring-[#0171F9]/30"
                }`}
            />
            {validationErrors.userName && (
              <span className="font-inter font-normal text-xs sm:text-sm text-red-600 mt-1">
                {validationErrors.userName}
              </span>
            )}
          </div>

          {/* Email Address field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
              Email Address
            </label>
            <input
              type="email"
              placeholder="Enter Email Address"
              value={emailAddress}
              onChange={(e) => {
                setEmailAddress(e.target.value);
                if (validationErrors.email) {
                  setValidationErrors({ ...validationErrors, email: "" });
                }
              }}
              className={`h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] placeholder:text-[#6B7280] outline-none focus:ring-2 transition ${validationErrors.email
                ? "focus:ring-red-500/30 border border-red-300"
                : "focus:ring-[#0171F9]/30"
                }`}
            />
            {validationErrors.email && (
              <span className="font-inter font-normal text-xs sm:text-sm text-red-600 mt-1">
                {validationErrors.email}
              </span>
            )}
          </div>

          {/* Role field */}
          <div className="flex flex-col gap-0.5">
            <label className="font-outfit font-medium text-sm sm:text-base text-[#212121] leading-6">
              Role
            </label>
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value as UserRole);
                if (validationErrors.role) {
                  setValidationErrors({ ...validationErrors, role: "" });
                }
              }}
              className={`h-10 sm:h-12 px-3 sm:px-4 rounded-lg bg-[#F3F4F5] font-inter font-normal text-sm text-[#6B7280] outline-none focus:ring-2 transition appearance-none cursor-pointer ${validationErrors.role
                ? "focus:ring-red-500/30 border border-red-300"
                : "focus:ring-[#0171F9]/30"
                }`}
            >
              <option value="" disabled>
                Select role
              </option>
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {validationErrors.role && (
              <span className="font-inter font-normal text-xs sm:text-sm text-red-600 mt-1">
                {validationErrors.role}
              </span>
            )}
          </div>

          {/* Submit button */}
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex items-center justify-center mt-6 sm:mt-8 px-4 sm:px-5 py-3 rounded-lg bg-[#0171F9] font-inter font-semibold text-sm sm:text-md text-white leading-6 hover:bg-[#0161dd] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (editingUser ? "Updating..." : "Creating...") : editingUser ? "Update User" : "Create User"}
          </button>
        </form>
      </aside>
    </div>
  );
}
