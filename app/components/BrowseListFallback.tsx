import Header from "./Header";
import Footer from "./Footer";

// Shown by the public browse pages (School / Teacher) while the list state is
// read from the URL. Those pages need useSearchParams, so the server-rendered
// HTML is this fallback: it carries the real Header, title, a search-bar and
// filter placeholder and card skeletons, instead of a blank screen. It has no
// inputs or links of its own (the real controls replace it once the page is
// interactive), and it is swapped out, not hydrated against the page content,
// so it cannot cause a hydration mismatch.
export default function BrowseListFallback({ title }: { title: string }) {
  return (
    <div className="min-h-screen bg-[#F8FAFE] flex flex-col" aria-busy="true">
      <Header />

      <div className="bg-white w-full">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-14">
          <div className="pt-8 sm:pt-12 lg:pt-[72px] pb-6 sm:pb-8">
            <h1 className="text-[#121212] font-[Inter] text-2xl sm:text-3xl lg:text-4xl xl:text-5xl font-bold leading-[1.2]">
              {title}
            </h1>
            <p className="text-[#121212] font-[Inter] text-sm sm:text-base lg:text-lg font-normal leading-[1.5] sm:leading-[26px] tracking-[0.2px] opacity-[0.88] mt-2">
              Share your experience to help other guest teachers.
            </p>
          </div>

          {/* Search bar placeholder */}
          <div className="pb-6 sm:pb-8">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center bg-[#E9F2FF] rounded-2xl p-2 shadow-[0_1px_2px_0_rgba(0,0,0,0.05)]">
              <div className="flex-1 h-12 sm:h-[54px] bg-white rounded-lg border border-[rgba(195,198,214,0.20)] animate-pulse" />
              <div className="flex-shrink-0 h-12 sm:h-[54px] w-full sm:w-[140px] bg-[#0171F9] opacity-60 rounded-lg animate-pulse" />
            </div>
          </div>
        </div>
      </div>

      <main className="flex-1 w-full">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-14 py-6 sm:py-8 pb-12 sm:pb-[80px]">
          <div className="flex flex-col lg:flex-row gap-5 sm:gap-7 items-start">
            {/* Filter panel placeholder */}
            <aside className="w-full lg:w-[302px] flex-shrink-0">
              <div className="bg-white rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.10)] p-4 sm:p-6 min-h-[200px] lg:min-h-[500px] animate-pulse">
                <div className="h-5 w-16 bg-gray-200 rounded mb-6" />
                <div className="h-10 w-full bg-gray-100 rounded-lg mb-6" />
                <div className="space-y-3">
                  <div className="h-4 w-2/3 bg-gray-200 rounded" />
                  <div className="h-4 w-1/2 bg-gray-200 rounded" />
                  <div className="h-4 w-3/5 bg-gray-200 rounded" />
                </div>
              </div>
            </aside>

            {/* Card skeletons */}
            <div className="sm:min-h-[600px] grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 lg:gap-7 content-start w-full">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="p-4 sm:p-5 rounded-xl border border-gray-100 bg-white animate-pulse">
                  <div className="space-y-2 w-full">
                    <div className="h-5 bg-gray-200 rounded w-2/5" />
                    <div className="h-4 bg-gray-200 rounded w-1/3" />
                  </div>
                  <div className="my-4 h-px bg-gray-100" />
                  <div className="grid grid-cols-3 gap-3">
                    <div className="h-10 bg-gray-200 rounded" />
                    <div className="h-10 bg-gray-200 rounded" />
                    <div className="h-10 bg-gray-200 rounded" />
                  </div>
                  <div className="mt-4 p-3 bg-gray-100 rounded-lg space-y-2">
                    <div className="h-3 bg-gray-200 rounded w-full" />
                    <div className="h-3 bg-gray-200 rounded w-5/6" />
                  </div>
                  <div className="mt-4 h-10 bg-gray-200 rounded-lg w-full" />
                </div>
              ))}
            </div>
          </div>
          <p role="status" className="sr-only">Loading…</p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
