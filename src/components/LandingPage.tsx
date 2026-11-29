import { useState } from "react";
import { ArrowRight, ArrowUpRight, Disc3, Search } from "lucide-react";

interface LandingPageProps {
  onLaunchPlayer: (initialSearch?: string) => void;
}

const DESIGN_METRICS = [
  {
    value: "100 ms",
    label: "Playback Sync Poll",
    detail: "Continuous getCurrentTime() alignment against [mm:ss.xx] LRC timestamps",
  },
  {
    value: "±4 sec",
    label: "Studio Master Window",
    detail: "Strict Topic & Official Audio duration filter excluding music videos",
  },
  {
    value: "4 Tiers",
    label: "Lyrics Waterfall",
    detail: "LRCLIB · JioSaavn · Lyrics.ovh · Gemini AI across global catalogs",
  },
  {
    value: "3.0 sec",
    label: "Manual Scroll Hold",
    detail: "Isolated lyrics scroll pause on wheel or touch before auto-recentering",
  },
];

const QUICK_LAUNCH_TRACKS = [
  {
    query: "Beat It Michael Jackson",
    title: "Beat It",
    artist: "Michael Jackson",
    album: "Thriller",
    duration: "4:18",
    note: "LRCLIB Exact Sync · 258s Studio Match",
  },
  {
    query: "golden hour JVKE",
    title: "golden hour",
    artist: "JVKE",
    album: "this is what ____ feels like",
    duration: "3:29",
    note: "Official Audio Match · Pop Ballad",
  },
  {
    query: "Indariki Abhayamunu",
    title: "Indariki Abhayamunu",
    artist: "Annamacharya Keerthana",
    album: "Devotional / Carnatic",
    duration: "Waterfall",
    note: "Regional Waterfall · Native Script & Transliteration",
  },
];

export function LandingPage({ onLaunchPlayer }: LandingPageProps) {
  const [heroQuery, setHeroQuery] = useState("");

  const handleHeroSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onLaunchPlayer(heroQuery.trim() || undefined);
  };

  return (
    <div className="min-h-screen bg-[#060608] text-white flex flex-col">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#060608]/85 backdrop-blur-xl">
        <div className="max-w-[1320px] mx-auto flex items-center justify-between gap-8 px-4 sm:px-8 py-4">
          <div className="flex items-center gap-3 shrink-0">
            <a
              href="#top"
              className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-sm"
            >
              Cadence
            </a>
            <span className="text-xs text-zinc-400 whitespace-nowrap">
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

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-300"
          >
            <a
              href="#metrics"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Metrics
            </a>
            <a
              href="#architecture"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <a
              href="#waterfall"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Waterfall
            </a>
            <a
              href="#catalog"
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Catalog
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onLaunchPlayer()}
              className="px-4 py-2 rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Open Player
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Section 1: Hero Split + 4-Column Design Metrics Strip */}
        <section className="max-w-[1320px] mx-auto px-4 sm:px-8 pt-10 sm:pt-14 pb-12 sm:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            {/* Hero Copy & Single Primary Action */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-8 py-2">
              <div className="flex flex-col gap-5">
                <p className="text-xs sm:text-sm text-zinc-400 font-medium">
                  Studio-Master Audio · Time-Synced Lyrics
                </p>

                <h1
                  className="font-display font-bold tracking-tight text-white leading-[1.06]"
                  style={{
                    fontSize: "clamp(2.25rem, 4vw, 3.75rem)",
                    textWrap: "balance",
                  }}
                >
                  Studio-accurate synced lyrics for every track.
                </h1>

                <p className="text-base sm:text-lg text-zinc-300 leading-relaxed max-w-xl">
                  Search any song from the iTunes catalog, stream official
                  YouTube studio audio matched within ±4 seconds of master
                  duration, and follow line-by-line lyrics inside an ambient
                  viewport.
                </p>
              </div>

              <div className="flex flex-col gap-4 max-w-xl">
                <form
                  onSubmit={handleHeroSearchSubmit}
                  className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
                >
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={heroQuery}
                      onChange={(e) => setHeroQuery(e.target.value)}
                      placeholder="Search any song or artist..."
                      aria-label="Search a song to open in player"
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-white/[0.06] border border-white/[0.12] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30 transition-colors"
                    />
                  </div>

                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-zinc-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <span>Launch Live Player</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </form>

                <p className="text-xs text-zinc-400">
                  Instant iTunes metadata · Unobstructed YouTube IFrame stream ·
                  Click-to-seek lyrics
                </p>
              </div>
            </div>

            {/* Hero Visual Container (16:9 matching split height) */}
            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[280px] sm:min-h-[360px] rounded-2xl overflow-hidden border border-white/[0.1] bg-zinc-950">
                <img
                  src="/src/assets/images/hero_lyric_studio_1795881720659.jpg"
                  alt="Minimalist dark-mode listening room with studio monitors and ambient lighting"
                  referrerPolicy="no-referrer"
                  className="w-full h-full lg:h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                <div className="absolute bottom-5 left-5 right-5 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs text-zinc-300 font-medium">
                      Ambient Listening Canvas
                    </p>
                    <p className="font-display text-lg font-semibold text-white mt-0.5">
                      600×600 Artwork Backdrop · Isolated Lyric Stage
                    </p>
                  </div>
                  <p className="font-mono tabular-nums text-xs text-emerald-300">
                    100 ms · [mm:ss.xx]
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Column Quantitative Design Metrics Strip */}
          <div
            id="metrics"
            className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-white/[0.09] rounded-2xl bg-white/[0.03] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]"
          >
            {DESIGN_METRICS.map((metric) => (
              <div key={metric.label} className="p-6 flex flex-col gap-2">
                <p className="font-display text-3xl font-bold tracking-tight text-white tabular-nums">
                  {metric.value}
                </p>
                <p className="text-sm font-semibold text-zinc-100">
                  {metric.label}
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {metric.detail}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 2: Core Architecture Asymmetric Bento Grid */}
        <section
          id="architecture"
          className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 sm:py-16 border-t border-white/[0.08]"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-xs text-zinc-400 font-medium mb-2">
                System Architecture
              </p>
              <h2
                className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white"
                style={{ textWrap: "balance" }}
              >
                Engineered around master timing and uninterrupted reading.
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* 01. Wide Bento Card with Hardware Image */}
            <article className="lg:col-span-2 rounded-2xl border border-white/[0.09] bg-white/[0.03] overflow-hidden grid grid-cols-1 md:grid-cols-2">
              <div className="p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    01. Strict Studio-Audio Master Matching
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed mt-3">
                    Music videos introduce 20–45 second opening skits that break
                    lyric timestamps. Cadence queries YouTube Topic and
                    Official Audio uploads, excludes live clips, covers,
                    remixes, and MVs, and verifies track length within ±4
                    seconds of the iTunes studio master.
                  </p>
                </div>

                <div className="pt-4 border-t border-white/[0.08] flex items-center gap-3 text-xs text-zinc-400 font-mono tabular-nums">
                  <span>Duration delta ≤ 4s</span>
                  <span aria-hidden="true">·</span>
                  <span>oEmbed verified</span>
                </div>
              </div>

              <div className="relative min-h-[220px] bg-zinc-950">
                <img
                  src="/src/assets/images/bento_audio_dial_1795881720617.jpg"
                  alt="Precision black anodized aluminum audio control dial and OLED level meter"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
              </div>
            </article>

            {/* 02. Compact Bento Card */}
            <article className="rounded-2xl border border-white/[0.09] bg-white/[0.03] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  02. Isolated Scroll & Click-to-Seek
                </h3>
                <p className="text-sm text-zinc-300 leading-relaxed mt-3">
                  Lyrics animate inside an isolated 70vh scroll container via{" "}
                  <code className="font-mono text-xs text-zinc-100">
                    container.scrollTo()
                  </code>
                  , preventing whole-page jumps so the top search bar stays
                  clickable at all times.
                </p>
              </div>

              <div className="pt-4 border-t border-white/[0.08] text-xs text-zinc-400">
                3.0s manual scroll pause · Floating Re-sync Scroll control
              </div>
            </article>

            {/* 03. Waterfall Card */}
            <article
              id="waterfall"
              className="rounded-2xl border border-white/[0.09] bg-white/[0.03] p-6 sm:p-8 flex flex-col justify-between gap-6"
            >
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  03. Four-Source Lyrics Waterfall
                </h3>
                <p className="text-sm text-zinc-300 leading-relaxed mt-3">
                  Sanitized titles cascade automatically from synced LRC
                  databases down to regional Indian and AI-verified plain-text
                  sources when synced tracks are unavailable.
                </p>
              </div>

              <ol className="flex flex-col gap-2.5 pt-4 border-t border-white/[0.08] text-xs text-zinc-300">
                <li className="flex items-center justify-between gap-2">
                  <span>01. LRCLIB Fuzzy Search</span>
                  <span className="font-mono text-emerald-300">Exact Sync</span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>02. JioSaavn Search API</span>
                  <span className="font-mono text-zinc-400">Regional</span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>03. Lyrics.ovh REST</span>
                  <span className="font-mono text-zinc-400">Plain Text</span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span>04. Gemini Search Grounding</span>
                  <span className="font-mono text-amber-200">AI Fallback</span>
                </li>
              </ol>
            </article>

            {/* 04. Ambient Stage & Controls Wide Card */}
            <article className="lg:col-span-2 rounded-2xl border border-white/[0.09] bg-white/[0.03] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    04. Unobstructed Embed & Custom Controls
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed mt-3">
                    The YouTube IFrame Player renders cleanly inside a square
                    audio card with zero covering overlays. Below, the custom
                    glassmorphic transport bar drives play, pause, 10-second
                    skips, drag-to-seek scrubbing, and volume directly via{" "}
                    <code className="font-mono text-xs text-zinc-100">
                      YT.Player
                    </code>
                    .
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-black/40 p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-zinc-300 shrink-0">
                      <Disc3 className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-white">
                        Live Attribution & Copyright
                      </p>
                      <p className="text-xs text-zinc-400">
                        iTunes release year · ℗ Label notice · Dynamic lyric
                        provider link
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Every stream credits the exact YouTube audio upload, iTunes
                    album record, and whichever lyrics provider resolved the
                    track.
                  </p>
                </div>
              </div>
            </article>
          </div>
        </section>

        {/* Section 3: Interactive Quick-Launch Catalog */}
        <section
          id="catalog"
          className="max-w-[1320px] mx-auto px-4 sm:px-8 py-12 sm:py-16 border-t border-white/[0.08]"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <p className="text-xs text-zinc-400 font-medium mb-2">
                Instant Verification
              </p>
              <h2
                className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white"
                style={{ textWrap: "balance" }}
              >
                Open the player with a studio track.
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onLaunchPlayer()}
              className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Open empty search</span>
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {QUICK_LAUNCH_TRACKS.map((item) => (
              <button
                key={item.query}
                type="button"
                onClick={() => onLaunchPlayer(item.query)}
                className="group text-left rounded-2xl border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/20 p-6 flex flex-col justify-between gap-5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-display text-lg font-bold text-white group-hover:text-emerald-300 transition-colors">
                      {item.title}
                    </h3>
                    <span className="font-mono tabular-nums text-xs text-zinc-400 shrink-0">
                      {item.duration}
                    </span>
                  </div>
                  <p className="text-sm text-zinc-300 mt-1">
                    {item.artist}
                    <span aria-hidden="true" className="mx-1.5 text-zinc-600">
                      ·
                    </span>
                    <span className="text-zinc-400">{item.album}</span>
                  </p>
                </div>

                <div className="flex items-center justify-between gap-3 pt-4 border-t border-white/[0.07] text-xs text-zinc-400">
                  <span>{item.note}</span>
                  <ArrowRight
                    className="w-4 h-4 text-zinc-400 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </button>
            ))}
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-white/[0.08] bg-black/40">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex flex-col gap-1.5 max-w-2xl">
            <div className="flex items-center gap-3">
              <span className="font-display text-base font-bold text-white">
                Cadence
              </span>
              <span className="text-xs text-zinc-400 whitespace-nowrap">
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
            <p className="text-xs text-zinc-500 leading-relaxed">
              All music, album artwork, and lyrics remain the property of their
              respective copyright owners. Audio is streamed directly via
              official YouTube embeds; no audio files are hosted or downloadable
              on this site.
            </p>
          </div>

          <div className="flex items-center gap-6 text-xs text-zinc-400 shrink-0">
            <a href="#metrics" className="hover:text-white transition-colors">
              Metrics
            </a>
            <a
              href="#architecture"
              className="hover:text-white transition-colors"
            >
              Architecture
            </a>
            <button
              type="button"
              onClick={() => onLaunchPlayer()}
              className="text-white font-semibold hover:underline underline-offset-4 cursor-pointer"
            >
              Launch Player
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
