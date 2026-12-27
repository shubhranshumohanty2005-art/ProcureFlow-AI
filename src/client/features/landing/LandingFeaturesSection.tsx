import { Link } from 'react-router-dom';
import { ArrowRight, Github, Sparkles } from 'lucide-react';
import { FEATURE_GROUPS, GOVERNANCE_ITEMS, LICENSE_NOTICES } from './chapters';

export function LandingFeaturesSection({ isAuthenticated }: { isAuthenticated: boolean }) {
  return (
    <div className="relative z-20 border-t border-[#f4efe8]/10 bg-[#09090b]">
      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#d9a466]">
            Features
          </p>
          <h2 className="mt-4 font-serif text-4xl leading-[1.06] tracking-tight text-[#f4efe8] sm:text-5xl">
            Built for teams that want{' '}
            <span className="italic text-[#e5b57c]">clarity at every handoff.</span>
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-[#a8a29a] sm:text-base">
            Multi-tenant procurement on Cloudflare Workers, D1, KV, and Workers AI—describing only
            the capabilities wired and running today.
          </p>
        </div>

        <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2">
          {FEATURE_GROUPS.map((group) => (
            <div
              key={group.tag}
              className="rounded-2xl border border-[#f4efe8]/10 bg-[#100f13] p-6 sm:p-7"
            >
              <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-[#d9a466]">
                {group.tag}
              </p>
              <div className="mt-5 space-y-5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="flex items-start gap-3.5">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#d9a466]/25 bg-[#d9a466]/10 text-[#e5b57c]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-[#f4efe8]">{item.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-[#a8a29a]">{item.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Controls & Guardrails */}
      <section className="border-y border-[#f4efe8]/10 bg-[#0d0c10] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-xl">
            <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#d9a466]">
              Controls &amp; Guardrails
            </p>
            <h2 className="mt-3 font-serif text-3xl leading-[1.08] tracking-tight text-[#f4efe8] sm:text-5xl">
              Deterministic rules where money moves.
            </h2>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {GOVERNANCE_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-xl border border-[#f4efe8]/10 bg-[#121116] p-5"
                >
                  <Icon className="h-4 w-4 text-[#e5b57c]" />
                  <h3 className="mt-3 text-sm font-semibold text-[#f4efe8]">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#a8a29a]">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Honest CTA */}
      <section className="mx-auto max-w-6xl px-4 py-24 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-[#d9a466]/25 bg-[radial-gradient(circle_at_75%_25%,rgba(217,164,102,0.18),transparent_55%),#111014] px-6 py-16 text-center sm:px-12">
          <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#d9a466]">
            Open-source procure-to-pay
          </p>
          <h2 className="mx-auto mt-4 max-w-2xl font-serif text-4xl leading-[1.05] text-[#f4efe8] sm:text-6xl">
            Bring calm control to every{' '}
            <span className="italic text-[#e5b57c]">purchase cycle.</span>
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-[#a8a29a]">
            Sign in with email OTP to open your workspace—complete with role-based access, 3-way
            matching, fraud flags, and an append-only audit log.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to={isAuthenticated ? '/dashboard' : '/login'}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#e5b57c] px-6 text-sm font-medium text-[#110e0b] transition-colors hover:bg-[#f0c89a]"
            >
              {isAuthenticated ? 'Open dashboard' : 'Sign in'}
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-full border border-[#f4efe8]/18 px-6 text-sm font-medium text-[#f4efe8] transition-colors hover:border-[#d9a466]/50 hover:bg-[#f4efe8]/5"
            >
              <Github className="h-4 w-4" />
              View source on GitHub
            </a>
          </div>
        </div>
      </section>

      {/* Footer + Self-hosted License Attribution */}
      <footer className="border-t border-[#f4efe8]/10 bg-[#08080a] py-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#d9a466]/40 bg-[#d9a466]/15 text-[#e5b57c]">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
              <span className="text-sm font-semibold text-[#f4efe8]">ProcureFlow AI</span>
              <span className="text-xs text-[#8d867e]">· Open-source procure-to-pay</span>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs text-[#a8a29a]">
              <a href="#how-it-works" className="hover:text-[#f4efe8] transition-colors">
                How it works
              </a>
              <a href="#features" className="hover:text-[#f4efe8] transition-colors">
                Features
              </a>
              <Link
                to={isAuthenticated ? '/dashboard' : '/login'}
                className="hover:text-[#f4efe8] transition-colors"
              >
                {isAuthenticated ? 'Open dashboard' : 'Sign in'}
              </Link>
              <a
                href="https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[#f4efe8] transition-colors"
              >
                GitHub
              </a>
            </div>
          </div>

          <div className="border-t border-[#f4efe8]/8 pt-4 text-[11px] text-[#7c756d]">
            Self-hosted assets &amp; open-source licenses:{' '}
            {LICENSE_NOTICES.map((entry, idx) => (
              <span key={entry.name}>
                <span className="text-[#a8a29a]">{entry.name}</span> ({entry.license})
                {idx < LICENSE_NOTICES.length - 1 ? ' · ' : ''}
              </span>
            ))}
            . License texts stored in <code className="text-[#a8a29a]">src/client/features/landing/licenses/</code>.
          </div>
        </div>
      </footer>
    </div>
  );
}
