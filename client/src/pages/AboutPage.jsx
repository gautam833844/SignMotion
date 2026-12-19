import { ActivityIcon, ArrowRightIcon, HistoryIcon, InfoIcon } from '../components/Icons.jsx';

const PIPELINE_STEPS = [
  { title: 'Video Upload', detail: 'MP4/WebM up to 25 MB' },
  { title: 'Validation & Trim', detail: 'FFprobe check · ≤ 30s limit' },
  { title: 'Landmarks', detail: 'MediaPipe Holistic (mc=2, ≤960px)' },
  { title: 'SL-GCN Model', detail: '263 isolated ISL glosses (CPU)' },
  { title: 'Recognized Text', detail: 'Confirm, copy & opt-in speech' },
];

const TECH_STACK = [
  {
    name: 'React 19 & Vite',
    role: 'Assistive sign-to-text interface, video preview & trim controls, Light/Dark/System themes, accessibility preferences, and printable reports',
  },
  {
    name: 'Node.js & Express',
    role: 'REST API, Multer & FFprobe validation, concurrency control, temporary file cleanup, and persistent Python worker orchestration',
  },
  {
    name: 'Python, MediaPipe & PyTorch',
    role: 'MediaPipe Holistic landmark extraction and OpenHands SL-GCN CPU inference over 263 ISL glosses',
  },
  {
    name: 'MongoDB & Mongoose',
    role: 'Schema-validated recognition history, confirmed communication text, search/filtering, and secondary diagnostic motion records',
  },
];

const FUTURE_CAPABILITIES = [
  {
    title: 'Larger & More Diverse Sentence-Level Datasets',
    detail: 'Expand beyond small pilot corpora with many verified signers across varied resolutions, lighting, and camera distances.',
  },
  {
    title: 'Reliable Continuous Sign Language Translation',
    detail: 'Move beyond isolated single words to translate full multi-word sentences, grammar, and conversational context.',
  },
  {
    title: 'Improved Unknown-Input Rejection',
    detail: 'Reliably filter unsupported signs, non-signing human movement, and out-of-language clips without collapsing valid recall.',
  },
  {
    title: 'Real-Time Camera Recognition',
    detail: 'Point a camera toward someone signing to receive live translated captions beneath the feed, inspired by tools such as Google Lens.',
  },
  {
    title: 'Multiple Sign Languages',
    detail: 'Introduce distinct, validated models for additional sign languages such as ASL and JSL with explicit language selection.',
  },
  {
    title: 'Animated Signing Research',
    detail: 'Investigate whether synthetic or animated signing media can be evaluated and supported separately from real human signing.',
  },
];

/**
 * Structured overview covering SignMotion's problem statement, proposed solution, implemented
 * prototype scope, workflow, technology stack, measured evaluation, limitations, and future vision.
 *
 * @param {{ onNavigate?: (pageId: string) => void }} [props]
 */
export default function AboutPage({ onNavigate }) {
  return (
    <div className="page-stack">
      {/* 1. Problem Statement & 2. Proposed Solution */}
      <div className="two-col-grid">
        <section className="card">
          <div className="about-section-head">
            <span className="about-step-num tabular-nums">01</span>
            <h2 className="section-title">Problem Statement</h2>
          </div>
          <p className="body-text">
            Deaf and hard-of-hearing sign language users frequently encounter barriers when
            communicating with people who do not understand sign language, and qualified human
            interpreters are not always available for everyday interactions.
          </p>
        </section>

        <section className="card">
          <div className="about-section-head">
            <span className="about-step-num tabular-nums">02</span>
            <h2 className="section-title">Proposed Solution</h2>
          </div>
          <p className="body-text">
            SignMotion validates an accessible video-to-text pipeline that translates isolated sign
            videos into highlighted readable text, user-confirmed corrections, large communication
            display, and deliberate speech playback—building the foundation for future live
            mobile captioning tools.
          </p>
        </section>
      </div>

      {/* 3. Current Working Prototype */}
      <section className="card">
        <div className="about-section-head about-section-head--between">
          <div className="about-section-head-group">
            <span className="about-step-num tabular-nums">03</span>
            <h2 className="section-title">Current Working Prototype</h2>
          </div>
          <span className="badge badge--ok">Implemented Prototype</span>
        </div>
        <p className="body-text">
          SignMotion is finalized as a functional <strong>video-upload-based prototype</strong> for
          isolated Indian Sign Language (ISL) word recognition. Live camera capture, continuous
          sentence translation, and additional sign languages are intentionally excluded from this
          release.
        </p>
        <ul className="compact-list">
          <li>MP4 and WebM upload validation up to <strong>25 MB</strong> and <strong>30 seconds</strong>, with browser preview and optional clip trimming to isolate active signs.</li>
          <li>Genuine pretrained <strong>OpenHands SL-GCN</strong> inference covering <strong>263 isolated ISL word glosses</strong> with Top-5 alternatives and explicit uncertainty/rejection statuses.</li>
          <li>Highlighted <strong>Recognized Text</strong> workspace keeping predicted words separate from manual confirmations/corrections, with copy, deliberate text-to-speech, Large Display, and <code>.txt</code> / <code>.json</code> / printable PDF reports.</li>
          <li>Searchable MongoDB <strong>Recognition History</strong>, <strong>Light / Dark / System</strong> themes, compact <strong>Accessibility Settings</strong>, and pixel-difference Motion Analysis under <strong>Advanced Diagnostics</strong>.</li>
        </ul>
      </section>

      {/* 4. How SignMotion Works */}
      <section className="card">
        <div className="about-section-head">
          <span className="about-step-num tabular-nums">04</span>
          <h2 className="section-title">How SignMotion Works</h2>
        </div>
        <div className="workflow-strip" role="list">
          {PIPELINE_STEPS.map((step, idx) => (
            <div key={step.title} className="workflow-step-wrap" role="listitem">
              <div className="workflow-step">
                <span className="workflow-index tabular-nums">0{idx + 1}</span>
                <strong className="workflow-title">{step.title}</strong>
                <span className="muted-text">{step.detail}</span>
              </div>
              {idx < PIPELINE_STEPS.length - 1 ? (
                <span className="workflow-arrow" aria-hidden="true">
                  <ArrowRightIcon size={15} />
                </span>
              ) : null}
            </div>
          ))}
        </div>
        <p className="muted-text eval-caveat">
          Privacy by design: uploaded clips are written temporarily under UUID filenames outside
          served paths, deleted in controller <code>finally</code> blocks after processing or
          cancellation, and only recognition reports, metadata, and optional confirmed text are
          persisted in MongoDB.
        </p>
      </section>

      {/* 5. Technology Stack */}
      <section className="card">
        <div className="about-section-head">
          <span className="about-step-num tabular-nums">05</span>
          <h2 className="section-title">Technology Stack</h2>
        </div>
        <div className="stack-grid">
          {TECH_STACK.map((item) => (
            <div key={item.name} className="stack-item">
              <strong className="stack-name">{item.name}</strong>
              <p className="muted-text">{item.role}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Model Evaluation */}
      <section className="card">
        <div className="about-section-head">
          <span className="about-step-num tabular-nums">06</span>
          <h2 className="section-title">Model Evaluation</h2>
        </div>
        <p className="muted-text">
          Measured on controlled held-out clips from the CC BY 4.0 INCLUDE dataset and non-signing /
          out-of-scope test videos using the pretrained SL-GCN checkpoint on CPU:
        </p>

        <div className="kpi-grid kpi-grid--about tabular-nums">
          <div className="kpi-tile">
            <span className="metric-label">Held-Out ISL Top-1 Matches</span>
            <strong className="metric-value">25 / 28</strong>
            <span className="metric-sub">Selected sampled subset (89.29%)</span>
          </div>
          <div className="kpi-tile">
            <span className="metric-label">Held-Out ISL Top-5 Matches</span>
            <strong className="metric-value">28 / 28</strong>
            <span className="metric-sub">All 3 Top-1 misses ranked #2</span>
          </div>
          <div className="kpi-tile">
            <span className="metric-label">False Accepts (Unsuitable / OOD)</span>
            <strong className="metric-value">7 / 11</strong>
            <span className="metric-sub">Walking, non-sign actions &amp; ASL clips</span>
          </div>
        </div>

        <p className="muted-text eval-caveat">
          These figures apply only to the tested isolated-sign subset and must not be interpreted as
          guaranteed real-world accuracy or reliable filtering of unknown signs or languages. A
          separate experimental 18-phrase ISL study in <code>D:\SignMotion_SLT_Lab</code> achieved
          only <strong>6 / 36 (16.7%)</strong> held-out accuracy and was intentionally{' '}
          <strong>not integrated</strong> into this application (see{' '}
          <code>docs/phrase-recognition-experiment.md</code>).
        </p>
      </section>

      {/* 7. Current Limitations */}
      <section className="card">
        <div className="about-section-head">
          <span className="about-step-num tabular-nums">07</span>
          <h2 className="section-title">Current Limitations</h2>
        </div>
        <div className="scope-callout scope-callout--warn" style={{ marginBottom: '12px' }}>
          <InfoIcon size={15} />
          <p>
            <strong>Experimental Prototype Notice:</strong> Predictions are unconfirmed suggestions
            requiring user verification, and prediction scores are not guaranteed accuracy. Do not
            rely on SignMotion for medical, emergency, or other critical communication, and do not
            use it as a replacement for a qualified human interpreter.
          </p>
        </div>
        <ul className="compact-list">
          <li><strong>Isolated ISL Scope Only:</strong> Supports 263 single-word ISL glosses; it does not translate arbitrary sentences, fingerspelling, ASL, JSL, or animated videos.</li>
          <li><strong>Out-of-Distribution Sensitivity:</strong> As shown by 7/11 false acceptances in testing, unsupported gestures, non-signing motion, or foreign sign languages may produce incorrect predictions.</li>
          <li><strong>Video Duration &amp; Pauses:</strong> Longer clips (up to 30 seconds) with idle pauses can dilute frame features; use the built-in Clip Trim Range to isolate the signing interval cleanly.</li>
          <li><strong>CPU Landmark Latency:</strong> MediaPipe Holistic extraction runs sequentially on CPU (~9.4 s average on short 2–4 s clips; significantly longer on untrimmed 30 s clips).</li>
        </ul>
      </section>

      {/* 8. Future Product Vision */}
      <section className="card">
        <div className="about-section-head about-section-head--between">
          <div className="about-section-head-group">
            <span className="about-step-num tabular-nums">08</span>
            <h2 className="section-title">Future Product Vision</h2>
          </div>
          <span className="badge badge--accent">Planned Roadmap (Not Implemented)</span>
        </div>
        <p className="body-text">
          Long-term objective: a camera-based sign language communication application that translates
          signing into readable captions directly below the live feed—inspired by the interaction
          concept of tools such as Google Lens. Every item below represents{' '}
          <strong>future scope only (not currently implemented)</strong>:
        </p>

        <div className="vision-grid">
          {FUTURE_CAPABILITIES.map((goal) => (
            <div key={goal.title} className="vision-item">
              <div className="vision-item-head">
                <strong className="stack-name">{goal.title}</strong>
                <span className="badge badge--neutral">Planned</span>
              </div>
              <p className="muted-text">{goal.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {onNavigate ? (
        <section className="card diagnostics-card" aria-label="Advanced video diagnostics">
          <div className="card-header-row">
            <div>
              <h3 className="card-title">Advanced Diagnostics (Motion Intensity Tool)</h3>
              <p className="muted-text">
                Access the standalone FFmpeg grayscale pixel-difference motion analyzer and motion
                history without cluttering primary sign-to-text navigation.
              </p>
            </div>
            <div className="toolbar-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('motion-analysis')}
              >
                <ActivityIcon size={14} />
                <span>Open Motion Analysis</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('motion-history')}
              >
                <HistoryIcon size={14} />
                <span>Motion History</span>
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
