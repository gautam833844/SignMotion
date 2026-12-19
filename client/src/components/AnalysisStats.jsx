import {
  formatDuration,
  formatFileSize,
  formatPercentage,
  formatResolution,
  formatTimestamp,
} from '../utils/formatters.js';
import { InfoIcon } from './Icons.jsx';

/**
 * Analytics metric cards displaying real backend values with Motion Score as primary metric.
 * @param {{ analysis: {
 *   id?: string;
 *   duration: number;
 *   fileSize: number;
 *   resolution: { width: number; height: number };
 *   framesAnalyzed: number;
 *   motionScore: number;
 *   createdAt?: string;
 * } }} props
 */
export default function AnalysisStats({ analysis }) {
  if (!analysis) {
    return null;
  }

  const pairCount = Number.isInteger(analysis.framesAnalyzed) && analysis.framesAnalyzed >= 2
    ? analysis.framesAnalyzed - 1
    : null;

  const secondaryMetrics = [
    { label: 'Duration', value: formatDuration(analysis.duration) },
    {
      label: 'Frames Analyzed',
      value: Number.isFinite(analysis.framesAnalyzed) ? String(analysis.framesAnalyzed) : '—',
    },
    { label: 'Resolution', value: formatResolution(analysis.resolution) },
    { label: 'File Size', value: formatFileSize(analysis.fileSize) },
  ];

  return (
    <section className="analytics-stack" aria-label="Motion analysis statistics">
      <div className="kpi-layout">
        <div className="card kpi-hero">
          <div className="kpi-hero-header">
            <span className="kpi-label">Motion Score</span>
            {analysis.createdAt ? (
              <span className="kpi-meta">{formatTimestamp(analysis.createdAt)}</span>
            ) : null}
          </div>
          <strong className="kpi-hero-value tabular-nums">
            {formatPercentage(analysis.motionScore)}
          </strong>
          <p className="kpi-hero-caption">
            {pairCount !== null
              ? `Arithmetic mean across ${pairCount} frame comparisons`
              : 'Average visual pixel change across sampled frames'}
          </p>
        </div>

        <div className="kpi-grid">
          {secondaryMetrics.map((metric) => (
            <div key={metric.label} className="card kpi-card">
              <span className="kpi-label">{metric.label}</span>
              <strong className="kpi-value tabular-nums">{metric.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="scope-callout">
        <InfoIcon size={15} />
        <p>
          Motion score reflects average visual pixel-intensity changes between sampled grayscale
          frames. It does not indicate sign language recognition accuracy or prediction confidence.
        </p>
      </div>
    </section>
  );
}
