import { Search, X, Loader2, ListMusic } from "lucide-react";

interface TopBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  onSubmitSearch: (query: string) => void;
  onClearSearch: () => void;
  isSearching: boolean;
  hasResults: boolean;
  isResultsOpen: boolean;
  onToggleResults: () => void;
  onFocusSearch: () => void;
  onGoHome?: () => void;
}

export function TopBar({
  query,
  onQueryChange,
  onSubmitSearch,
  onClearSearch,
  isSearching,
  hasResults,
  isResultsOpen,
  onToggleResults,
  onFocusSearch,
  onGoHome,
}: TopBarProps) {
  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmitSearch(query);
  };

  return (
    <header className="relative z-30 flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-8 py-4 border-b border-white/[0.08] bg-black/40 backdrop-blur-xl">
      {/* Zone 1: Brand Wordmark */}
      <div className="flex items-center gap-3 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onGoHome?.();
          }}
          className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-sm"
        >
          Cadence
        </a>
        <span className="hidden sm:inline text-xs text-zinc-400 whitespace-nowrap">
          built by{" "}
          <a
            href="https://darshitsarma.ai.studio/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-zinc-200 hover:text-white underline decoration-white/30 underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-sm"
          >
            Darshit
          </a>
        </span>
      </div>

      {/* Zone 2: Fast iTunes Song Search Bar */}
      <form
        onSubmit={handleFormSubmit}
        className="relative flex-1 max-w-xl"
        role="search"
      >
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onFocus={onFocusSearch}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search any song or artist (e.g. Beat It Michael Jackson, golden hour JVKE)..."
          aria-label="Search songs or artists"
          className="w-full h-10 pl-10 pr-10 rounded-xl bg-white/[0.08] border border-white/[0.1] text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:bg-white/[0.12] focus:border-white/25 transition-colors"
        />
        {isSearching ? (
          <Loader2
            className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-300 animate-spin"
            aria-label="Searching"
          />
        ) : query.length > 0 ? (
          <button
            type="button"
            onClick={onClearSearch}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}
      </form>

      {/* Zone 3: Single Primary Action (Toggle Results) */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onToggleResults}
          disabled={!hasResults && !isSearching}
          className={`inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            isResultsOpen
              ? "bg-white text-zinc-950 hover:bg-zinc-200"
              : "bg-white/[0.1] text-white hover:bg-white/[0.16] border border-white/10"
          }`}
        >
          <ListMusic className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{isResultsOpen ? "Hide Results" : "Search Results"}</span>
        </button>
      </div>
    </header>
  );
}
