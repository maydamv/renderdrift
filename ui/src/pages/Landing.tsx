import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { LogoLockup } from '../components/BrandLogo.jsx';

/** Reveals `.reveal` elements as they scroll into view; instant under reduced motion. */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.reveal');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((el) => el.classList.add('revealed'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('revealed');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

const FEATURES = [
  {
    tag: 'pixelmatch',
    title: 'Pixel-perfect diffing',
    body: 'Every deploy is compared against an approved baseline, pixel by pixel. Only the pages that actually changed surface for review — never the noise.',
  },
  {
    tag: 'quick · full · specific',
    title: 'Three run modes',
    body: 'A fast smoke test over your curated paths, a complete crawl of the sitemap, or a scoped run over one section. One click each.',
  },
  {
    tag: 'approve → baseline',
    title: 'Review workflow',
    body: 'Approve a diff and it becomes the new baseline. Reject it and the previous one stays. No more "is this a real bug?" debates.',
  },
  {
    tag: 'slack · telegram',
    title: 'Alerts where you work',
    body: 'The moment a run finishes, Slack and Telegram get the result — with the worst diff attached as an image. No dashboards to babysit.',
  },
  {
    tag: 'linear',
    title: 'Issues in one click',
    body: 'Spot a regression? File a Linear issue straight from the diff view, with the path, viewport, diff % and screenshots pre-attached.',
  },
  {
    tag: 'multi-project',
    title: 'A project per site',
    body: 'Each site gets its own baselines, run history, cron schedules and deploy webhook. Onboard a new frontend in minutes.',
  },
];

const PIPELINE = [
  {
    title: 'Deploy fires a webhook',
    body: 'Your pipeline calls the project webhook on every deploy — or you trigger a run by hand.',
    code: 'POST /webhooks/deploy',
  },
  {
    title: 'Crawl & capture',
    body: 'Playwright walks the sitemap and screenshots every page, on every viewport you care about.',
    code: 'playwright · 4 parallel tabs',
  },
  {
    title: 'Diff against baseline',
    body: 'Each capture is compared pixel-by-pixel with the approved baseline. Changed pages are flagged.',
    code: 'pixelmatch · per viewport',
  },
  {
    title: 'Review & approve',
    body: 'Approve to promote the capture to baseline, reject to keep the old one, or send it to Linear.',
    code: 'baseline updated',
  },
];

// `cells` draws the coverage strip: which slice of the sitemap each mode walks.
const MODES = [
  {
    name: 'Quick',
    accent: 'brand',
    duration: '~ minutes',
    scope: 'A handful of critical paths',
    body: 'A curated list of critical paths — landing, checkout, pricing. The smoke test you run on every deploy.',
    triggers: ['cron', 'webhook', 'manual'],
    cells: [1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1],
  },
  {
    name: 'Full',
    accent: 'ink',
    duration: 'hours',
    scope: 'Every page in the sitemap',
    body: 'The entire sitemap, auto-discovered or explicit. Complete coverage for release days and big refactors.',
    triggers: ['cron', 'webhook', 'manual'],
    cells: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  },
  {
    name: 'Specific',
    accent: 'accent',
    duration: 'scoped',
    scope: 'One section, by path segment',
    body: 'One section of the site, filtered by path segment — /products, /blog, /docs. Perfect after a targeted change.',
    triggers: ['manual'],
    cells: [0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  },
];

const PLANS = [
  {
    name: 'On your laptop',
    price: 'npm run dev:local',
    period: '',
    tagline: 'Postgres and Redis in Docker, API, worker and UI with hot reload.',
    features: [
      'One command, three processes',
      'Bundled demo site to try a regression',
      'Unlimited projects and pages',
    ],
    cta: 'Read the setup guide',
    highlight: false,
  },
  {
    name: 'On your server',
    price: 'docker compose up',
    period: '',
    tagline: 'API, worker, Postgres and Redis in one stack. Your data never leaves it.',
    features: [
      'Quick, Full and Specific run modes',
      'Slack, Telegram and Linear built in',
      'Webhook per project for every deploy',
      'Teammates, roles and an audit trail',
    ],
    cta: 'Self-host it',
    highlight: true,
    badge: 'Recommended',
  },
  {
    name: 'In your pipeline',
    price: 'POST /webhooks/…',
    period: '',
    tagline: 'Point your deploy hook at a project and every release gets a visual check.',
    features: [
      'Works with any CI or PaaS',
      'Cron schedules per project',
      'Bearer-token API for scripts',
    ],
    cta: 'See the API',
    highlight: false,
  },
];

function FakePage({ drift }: { drift?: boolean }) {
  return (
    <>
      <div className="fake-nav">
        <span className="fake-logo" />
        <span className="fake-navlink" />
        <span className="fake-navlink" />
        <span className="fake-navlink" />
      </div>
      <div className="fake-headline" />
      <div className="fake-headline-2" />
      <div className="fake-sub" />
      <div className="fake-sub-2" />
      <div className="fake-cards">
        <div className="fake-card" />
        <div className={`fake-card ${drift ? 'fake-card-drift' : ''}`}>
          {drift && (
            <>
              <span className="drift-hatch" />
              <span className="diff-drift-label">+2.41%</span>
            </>
          )}
        </div>
        <div className="fake-card" />
      </div>
    </>
  );
}

function DiffStage() {
  const [pos, setPos] = useState(50);
  const [touched, setTouched] = useState(false);

  return (
    <div className="diff-stage">
      <div className="diff-stage-bar">
        <span className="dot dot-red" />
        <span className="dot dot-yellow" />
        <span className="dot dot-green" />
        <span className="diff-stage-url">app.renderdrift.io/runs/482 · /pricing</span>
        <span className="diff-stage-hint">drag to compare</span>
      </div>
      <div className="diff-viewport">
        <div className="diff-layer diff-layer-baseline" aria-hidden="true">
          <span className="diff-layer-tag">BASELINE</span>
          <FakePage />
        </div>
        <div
          className="diff-layer diff-layer-current"
          aria-hidden="true"
          style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
        >
          <span className="diff-layer-tag">CURRENT</span>
          <FakePage drift />
        </div>
        <div className="diff-scan" aria-hidden="true" />
        <input
          type="range"
          className="diff-range"
          min={0}
          max={100}
          value={pos}
          onChange={(e) => {
            setPos(Number(e.target.value));
            setTouched(true);
          }}
          aria-label="Compare baseline and current screenshot"
        />
        <div
          className={`diff-handle ${touched ? '' : 'diff-handle-pulse'}`}
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="diff-stage-meta">
        <span><strong>diff 2.41%</strong></span>
        <span>desktop · 1440×900</span>
        <span>pending review</span>
        <span>run #482 · full</span>
      </div>
    </div>
  );
}

export function Landing() {
  const { user } = useAuth();
  useReveal();

  return (
    <div className="landing">
      {/* ────────── Navigation ────────── */}
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <Link to="/" className="landing-logo" aria-label="Renderdrift">
            <LogoLockup mark={30} />
          </Link>
          <nav className="landing-nav-links">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#modes">Run modes</a>
            <a href="#open-source">Open source</a>
          </nav>
          <div className="landing-nav-cta">
            {user ? (
              <Link to="/app" className="btn btn-primary">Go to dashboard</Link>
            ) : (
              <>
                <Link to="/login" className="btn">Log in</Link>
                <Link to="/register" className="btn btn-primary">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ────────── Hero ────────── */}
      <section className="landing-hero">
        <div className="hero-glow hero-glow-blue" aria-hidden="true" />
        <div className="hero-glow hero-glow-amber" aria-hidden="true" />
        <div className="landing-hero-copy">
          <span className="landing-eyebrow hero-enter">watching every deploy · pixel by pixel</span>
          <h1 className="landing-hero-title hero-enter hero-enter-2">
            See every pixel your deploy <em>moved.</em>
          </h1>
          <p className="landing-hero-sub hero-enter hero-enter-3">
            Renderdrift screenshots your whole site after each deploy and diffs it against the
            baseline your team approved. Broken layouts, missing assets, accidental redesigns —
            caught before your users see them, without touching your app's code.
          </p>
          <div className="landing-hero-actions hero-enter hero-enter-4">
            <a href="https://github.com/maydamv/renderdrift" className="btn btn-primary btn-lg" target="_blank" rel="noreferrer">Star it on GitHub</a>
            <a href="#how" className="btn btn-lg">See how it works</a>
          </div>
        </div>
        <div className="landing-hero-visual hero-enter hero-enter-5">
          <DiffStage />
        </div>
      </section>

      {/* ────────── Trust ────────── */}
      <div className="landing-hero-trust">
        <span>Built on open tools you already trust</span>
        <div className="landing-hero-logos">
          <div className="logos-track">
            {[0, 1].map((copy) => (
              <React.Fragment key={copy}>
                <span aria-hidden={copy === 1}>PLAYWRIGHT</span>
                <span aria-hidden={copy === 1}>PIXELMATCH</span>
                <span aria-hidden={copy === 1}>FASTIFY</span>
                <span aria-hidden={copy === 1}>POSTGRESQL</span>
                <span aria-hidden={copy === 1}>REDIS</span>
                <span aria-hidden={copy === 1}>BULLMQ</span>
                <span aria-hidden={copy === 1}>REACT</span>
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* ────────── Features ────────── */}
      <section id="features" className="landing-section">
        <div className="landing-section-inner">
          <div className="landing-section-head reveal">
            <span className="landing-section-kicker">features</span>
            <h2>Everything you need to ship UI with confidence</h2>
            <p>From the first commit to the final approval, Renderdrift plugs into the workflow you already have.</p>
          </div>
          <div className="features-grid">
            {FEATURES.map((f, i) => (
              <div className="feature-card reveal" style={{ transitionDelay: `${i * 70}ms` }} key={f.title}>
                <span className="feature-tag">{f.tag}</span>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ────────── How it works ────────── */}
      <section id="how" className="landing-section landing-section-dark">
        <div className="landing-section-inner">
          <div className="landing-section-head reveal">
            <span className="landing-section-kicker">pipeline</span>
            <h2>From deploy to verdict, automatically</h2>
            <p>Four steps run on their own every time your site changes. You only show up for the last one.</p>
          </div>
          <div className="pipeline-grid">
            {PIPELINE.map((step, i) => (
              <div className="pipeline-step reveal" style={{ transitionDelay: `${i * 110}ms` }} key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
                <span className="pipeline-code">{step.code}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ────────── Run modes ────────── */}
      <section id="modes" className="landing-section landing-section-alt">
        <div className="landing-section-inner">
          <div className="landing-section-head reveal">
            <span className="landing-section-kicker">run modes</span>
            <h2>The right coverage for the moment</h2>
            <p>Not every deploy needs a full crawl. Pick the scope that matches the change.</p>
          </div>
          <div className="modes-grid">
            {MODES.map((mode, i) => (
              <article
                className={`mode-card mode-card-${mode.accent} reveal`}
                style={{ transitionDelay: `${i * 90}ms` }}
                key={mode.name}
              >
                <div className="mode-card-head">
                  <span className="mode-index">{String(i + 1).padStart(2, '0')}</span>
                  <span className="mode-duration">{mode.duration}</span>
                </div>
                <h3>{mode.name}</h3>
                <div className="mode-scope">
                  <div className="mode-scope-strip" aria-hidden="true">
                    {mode.cells.map((on, c) => (
                      <span className={on ? 'is-on' : ''} key={c} />
                    ))}
                  </div>
                  <span className="mode-scope-label">{mode.scope}</span>
                </div>
                <p>{mode.body}</p>
                <div className="mode-triggers">
                  {mode.triggers.map((t) => (
                    <span className="mode-trigger-chip" key={t}>{t}</span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ────────── Open source ────────── */}
      <section id="open-source" className="landing-section">
        <div className="landing-section-inner">
          <div className="landing-section-head reveal">
            <span className="landing-section-kicker">open source</span>
            <h2>Free, MIT-licensed, and yours to run</h2>
            <p>No accounts, no per-page billing. Clone it, run it wherever your site lives.</p>
          </div>
          <div className="pricing-grid">
            {PLANS.map((plan, i) => (
              <div
                key={plan.name}
                className={`pricing-card reveal ${plan.highlight ? 'pricing-card-highlight' : ''}`}
                style={{ transitionDelay: `${i * 90}ms` }}
              >
                {plan.badge && <span className="pricing-badge">{plan.badge}</span>}
                <div className="pricing-name">{plan.name}</div>
                <div className="pricing-price">
                  <span className="pricing-price-value">{plan.price}</span>
                  <span className="pricing-price-period">{plan.period}</span>
                </div>
                <p className="pricing-tagline">{plan.tagline}</p>
                <ul className="pricing-features">
                  {plan.features.map((feat) => (
                    <li key={feat}>
                      <span className="pricing-check">✓</span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
                <a
                  href="https://github.com/maydamv/renderdrift#quick-start"
                  target="_blank"
                  rel="noreferrer"
                  className={`btn ${plan.highlight ? '' : 'btn-primary'} pricing-cta`}
                >
                  {plan.cta}
                </a>
              </div>
            ))}
          </div>
          <p className="pricing-note">
            Open source under the MIT license. Screenshots and baselines stay on your own disk.
          </p>
        </div>
      </section>

      {/* ────────── CTA ────────── */}
      <section className="landing-cta">
        <div className="cta-glow cta-glow-blue" aria-hidden="true" />
        <div className="cta-glow cta-glow-amber" aria-hidden="true" />
        <div className="landing-cta-inner reveal">
          <h2>Stop hunting visual bugs <em>by hand.</em></h2>
          <p>One docker compose command and your next deploy gets a visual check.</p>
          <div className="landing-cta-actions">
            <Link to="/register" className="btn btn-primary btn-lg">Create your account</Link>
            <Link to="/login" className="btn btn-lg btn-ghost">I already have an account</Link>
          </div>
        </div>
      </section>

      {/* ────────── Footer ────────── */}
      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div className="landing-logo landing-logo-footer">
            <LogoLockup mark={28} />
          </div>
          <div className="landing-footer-cols">
            <div>
              <h4>Product</h4>
              <a href="#features">Features</a>
              <a href="#open-source">Open source</a>
              <a href="#how">How it works</a>
            </div>
            <div>
              <h4>Project</h4>
              <a href="https://github.com/maydamv/renderdrift" target="_blank" rel="noreferrer">GitHub</a>
              <a href="https://github.com/maydamv/renderdrift/issues" target="_blank" rel="noreferrer">Issues</a>
              <a href="https://github.com/maydamv/renderdrift/blob/main/CONTRIBUTING.md" target="_blank" rel="noreferrer">Contributing</a>
            </div>
            <div>
              <h4>Docs</h4>
              <a href="https://github.com/maydamv/renderdrift#quick-start" target="_blank" rel="noreferrer">Quick start</a>
              <a href="https://github.com/maydamv/renderdrift#how-it-works" target="_blank" rel="noreferrer">How it works</a>
              <a href="https://github.com/maydamv/renderdrift/blob/main/LICENSE" target="_blank" rel="noreferrer">MIT license</a>
            </div>
          </div>
        </div>
        <div className="landing-footer-bottom">
          © {new Date().getFullYear()} Renderdrift contributors · MIT license
        </div>
      </footer>
    </div>
  );
}
