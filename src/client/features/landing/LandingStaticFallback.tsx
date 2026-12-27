import { STORY_CHAPTERS } from './chapters';

function StageGlyph({ index }: { index: number }) {
  const stroke = '#d9a466';
  const subtle = 'rgba(244, 239, 232, 0.22)';
  switch (index) {
    case 0: // Request form
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="24" y="14" width="72" height="92" rx="6" fill="#171413" stroke={stroke} strokeWidth="2" />
          <line x1="38" y1="36" x2="66" y2="36" stroke={stroke} strokeWidth="3" />
          <line x1="38" y1="54" x2="82" y2="54" stroke={subtle} strokeWidth="2.5" />
          <line x1="38" y1="68" x2="78" y2="68" stroke={subtle} strokeWidth="2.5" />
          <line x1="38" y1="82" x2="70" y2="82" stroke={subtle} strokeWidth="2.5" />
        </svg>
      );
    case 1: // Approval stamp
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="20" y="16" width="80" height="88" rx="6" fill="#171413" stroke={subtle} strokeWidth="1.5" />
          <circle cx="60" cy="60" r="24" fill="rgba(184, 88, 56, 0.16)" stroke="#c76946" strokeWidth="2.5" />
          <circle cx="60" cy="60" r="18" fill="none" stroke="#c76946" strokeWidth="1" />
          <path d="M51 60l6 6 12-13" fill="none" stroke="#f0c89a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 2: // Quotes triad
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="14" y="28" width="38" height="66" rx="4" fill="#141317" stroke={subtle} strokeWidth="1.5" />
          <rect x="68" y="28" width="38" height="66" rx="4" fill="#141317" stroke={subtle} strokeWidth="1.5" />
          <rect x="38" y="18" width="44" height="82" rx="5" fill="#1c1815" stroke={stroke} strokeWidth="2.5" />
          <line x1="48" y1="44" x2="72" y2="44" stroke={stroke} strokeWidth="3" />
          <line x1="48" y1="60" x2="70" y2="60" stroke={subtle} strokeWidth="2.5" />
          <line x1="48" y1="74" x2="66" y2="74" stroke={subtle} strokeWidth="2.5" />
        </svg>
      );
    case 3: // Purchase Order
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="24" y="14" width="72" height="92" rx="6" fill="#171413" stroke={stroke} strokeWidth="2" />
          <rect x="24" y="14" width="72" height="24" rx="5" fill="#231c16" stroke={stroke} strokeWidth="1.5" />
          <line x1="44" y1="14" x2="76" y2="14" stroke={stroke} strokeWidth="5" />
          <line x1="36" y1="54" x2="84" y2="54" stroke={subtle} strokeWidth="2.5" />
          <line x1="36" y1="70" x2="84" y2="70" stroke={subtle} strokeWidth="2.5" />
          <rect x="36" y="84" width="48" height="10" rx="2" fill="rgba(217, 164, 102, 0.35)" />
        </svg>
      );
    case 4: // Parcel box
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <polygon points="60,22 98,42 98,82 60,102 22,82 22,42" fill="#1f1914" stroke={stroke} strokeWidth="2" />
          <polyline points="22,42 60,62 98,42" fill="none" stroke={stroke} strokeWidth="1.8" />
          <line x1="60" y1="62" x2="60" y2="102" stroke={stroke} strokeWidth="1.8" />
          <rect x="32" y="64" width="18" height="12" rx="1.5" fill="rgba(244, 239, 232, 0.25)" />
        </svg>
      );
    case 5: // 3-Way Match
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="20" y="22" width="48" height="64" rx="4" fill="#141317" stroke={subtle} strokeWidth="1.8" />
          <rect x="36" y="28" width="48" height="64" rx="4" fill="#151916" stroke="#74b596" strokeWidth="1.8" />
          <rect x="52" y="34" width="48" height="64" rx="4" fill="#171413" stroke={stroke} strokeWidth="2" />
          <line x1="16" y1="64" x2="104" y2="64" stroke="#f0c89a" strokeWidth="2.5" />
        </svg>
      );
    case 6: // Protection Shield
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <path
            d="M60 16 L96 30 L92 64 Q86 90 60 106 Q34 90 28 64 L24 30 Z"
            fill="#171413"
            stroke={stroke}
            strokeWidth="2.5"
          />
          <circle cx="60" cy="58" r="18" fill="none" stroke="rgba(217, 164, 102, 0.45)" strokeWidth="1.5" />
          <path d="M51 58l6 6 12-13" fill="none" stroke="#f0c89a" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default: // Payment Voucher
      return (
        <svg viewBox="0 0 120 120" className="h-24 w-24" aria-hidden="true">
          <rect x="14" y="30" width="92" height="60" rx="6" fill="#171413" stroke={stroke} strokeWidth="2.5" />
          <line x1="26" y1="50" x2="62" y2="50" stroke={stroke} strokeWidth="3" />
          <line x1="26" y1="64" x2="54" y2="64" stroke={subtle} strokeWidth="2.5" />
          <circle cx="84" cy="60" r="13" fill="none" stroke="#f0c89a" strokeWidth="2" />
          <path d="M78 60l4 4 8-9" fill="none" stroke="#f0c89a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

export function LandingStaticFallback({ reason }: { reason: 'reduced-motion' | 'no-webgl' }) {
  return (
    <section
      id="how-it-works"
      aria-label="How ProcureFlow AI works — eight-stage procurement story"
      data-testid="landing-static-fallback"
      data-fallback-reason={reason}
      className="relative mx-auto max-w-6xl px-4 pb-20 pt-24 sm:px-6 lg:px-8"
    >
      <div className="mb-14 max-w-2xl">
        <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#d9a466]">
          How it works · Eight stages
        </p>
        <h1 className="mt-4 font-serif text-4xl leading-[1.06] tracking-tight text-[#f4efe8] sm:text-6xl">
          One document, guided from{' '}
          <span className="italic text-[#e5b57c]">request to payment.</span>
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-[#a8a29a] sm:text-base">
          Static view shown for {reason === 'reduced-motion' ? 'reduced motion' : 'devices without WebGL'}.
          Every step runs with deterministic integer-paise arithmetic and an append-only audit log.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STORY_CHAPTERS.map((chapter) => (
          <article
            key={chapter.id}
            id={chapter.id}
            className="flex flex-col justify-between rounded-2xl border border-[#f4efe8]/10 bg-[#121115]/90 p-5"
          >
            <div>
              <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.18em] text-[#d9a466]">
                <span>{chapter.num} · {chapter.label}</span>
                <span className="text-[#a8a29a]">{chapter.role}</span>
              </div>
              <div className="my-5 flex items-center justify-center rounded-xl border border-[#f4efe8]/8 bg-[#0b0a0d] py-4">
                <StageGlyph index={chapter.index} />
              </div>
              <h3 className="font-serif text-2xl leading-tight text-[#f4efe8]">
                {chapter.heading}{' '}
                <span className="italic text-[#e5b57c]">{chapter.headingAccent}</span>
              </h3>
              <p className="mt-2.5 text-xs leading-relaxed text-[#a8a29a]">{chapter.summary}</p>
            </div>
            <p className="mt-4 border-t border-[#f4efe8]/10 pt-3 text-[11px] leading-relaxed text-[#8d867e]">
              {chapter.detail}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
