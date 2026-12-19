import { useState } from 'react';
import { formatDuration, formatPercentage } from '../utils/formatters.js';

/**
 * Analytical motion timeline chart on an undistorted 0-100% scale with subtle grid lines,
 * zero-motion baseline handling, and an accessible raw values table toggle.
 * @param {{ timeline: Array<{ timestamp: number; motionPercentage: number }> }} props
 */
export default function MotionTimelineChart({ timeline }) {
  const [viewMode, setViewMode] = useState('chart');
  const [activeIndex, setActiveIndex] = useState(null);

  if (!Array.isArray(timeline) || timeline.length === 0) {
    return (
      <section className="card">
        <h3 className="card-title">Motion Timeline</h3>
        <p className="muted-text">No timeline comparison intervals are available for this record.</p>
      </section>
    );
  }

  const peak = timeline.reduce(
    (max, item) => (item.motionPercentage > max.motionPercentage ? item : max),
    timeline[0]
  );

  const isAllZero = peak.motionPercentage === 0;
  const inspectedEntry =
    activeIndex !== null && timeline[activeIndex] ? timeline[activeIndex] : null;

  return (
    <section className="card" aria-label="Motion timeline chart">
      <div className="chart-header">
        <div>
          <h3 className="card-title">Motion Timeline</h3>
          <p className="muted-text tabular-nums">
            {timeline.length} frame-pair intervals ·{' '}
            {isAllZero
              ? 'Zero motion detected (0% across all intervals)'
              : `Peak ${formatPercentage(peak.motionPercentage)} at ${formatDuration(peak.timestamp)}`}
          </p>
        </div>

        <div className="chart-controls">
          <span className="chart-readout tabular-nums" aria-live="polite">
            {inspectedEntry
              ? `${formatDuration(inspectedEntry.timestamp)} → ${formatPercentage(
                  inspectedEntry.motionPercentage
                )}`
              : 'Hover or focus a bar to inspect'}
          </span>

          <div className="segmented-control" role="group" aria-label="Timeline view mode">
            <button
              type="button"
              className={`segmented-btn${viewMode === 'chart' ? ' segmented-btn--active' : ''}`}
              aria-pressed={viewMode === 'chart'}
              onClick={() => setViewMode('chart')}
            >
              Chart
            </button>
            <button
              type="button"
              className={`segmented-btn${viewMode === 'table' ? ' segmented-btn--active' : ''}`}
              aria-pressed={viewMode === 'table'}
              onClick={() => setViewMode('table')}
            >
              Values
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'chart' ? (
        <div className="chart-shell">
          <div className="chart-y-axis tabular-nums" aria-hidden="true">
            <span>100%</span>
            <span>75%</span>
            <span>50%</span>
            <span>25%</span>
            <span>0%</span>
          </div>

          <div className="chart-scroll">
            <div className="chart-plot">
              <div className="chart-gridlines" aria-hidden="true">
                <span className="chart-gridline" />
                <span className="chart-gridline" />
                <span className="chart-gridline" />
                <span className="chart-gridline" />
                <span className="chart-gridline chart-gridline--baseline" />
              </div>

              <div
                className="chart-bars"
                role="list"
                aria-label="Frame pair motion percentage timeline"
              >
                {timeline.map((entry, index) => {
                  const clamped = Math.min(100, Math.max(0, Number(entry.motionPercentage) || 0));
                  const isActive = activeIndex === index;

                  return (
                    <div
                      key={`${entry.timestamp}-${index}`}
                      role="listitem"
                      className={`chart-bar-col${isActive ? ' chart-bar-col--active' : ''}`}
                      tabIndex={0}
                      aria-label={`Timestamp ${formatDuration(entry.timestamp)}: ${formatPercentage(
                        clamped
                      )} motion`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseLeave={() => setActiveIndex(null)}
                      onFocus={() => setActiveIndex(index)}
                      onBlur={() => setActiveIndex(null)}
                    >
                      <div className="chart-bar-area">
                        <div
                          className={`chart-bar-fill${
                            clamped === 0 ? ' chart-bar-fill--zero' : ''
                          }`}
                          style={{ height: `${clamped}%` }}
                        />
                      </div>
                      <span className="chart-x-label tabular-nums">
                        {formatDuration(entry.timestamp)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="table-wrap timeline-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Interval #</th>
                <th scope="col">Timestamp</th>
                <th scope="col" className="text-right">
                  Motion Percentage
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {timeline.map((entry, index) => (
                <tr key={`${entry.timestamp}-${index}`}>
                  <td>{index + 1}</td>
                  <td>{formatDuration(entry.timestamp)}</td>
                  <td className="text-right">{formatPercentage(entry.motionPercentage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="chart-axis-footer">
        <span>X-axis: Sample timestamp (seconds)</span>
        <span>Y-axis: Changed pixels (%) on 0%–100% linear scale</span>
      </div>
    </section>
  );
}
