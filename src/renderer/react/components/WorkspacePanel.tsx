import type {
  AgentLogCategory,
  AgentStatus
} from "../../../shared/types";
import { TIMELINE_CATEGORIES } from "../../app/constants";
import type { TimelineEntry } from "../types";

interface WorkspacePanelProps {
  finalMessage: string;
  logs: TimelineEntry[];
  selectedCategories: Set<AgentLogCategory>;
  screenshot: {
    activeWindowTitle: string;
    capturedAt: string;
    dataUrl: string;
    height: number;
    left: number;
    mouseX: number;
    mouseY: number;
    relativeMouseX: number;
    relativeMouseY: number;
    width: number;
    top: number;
  } | null;
  status: AgentStatus;
  statusMessage: string;
  onToggleCategory: (category: AgentLogCategory) => void;
}

function screenMeta(
  screenshot: WorkspacePanelProps["screenshot"]
): string {
  if (!screenshot) {
    return "Waiting for the first screenshot.";
  }

  return [
    `Window ${screenshot.activeWindowTitle || "Unknown"}`,
    `Bounds ${screenshot.width} x ${screenshot.height} at (${screenshot.left}, ${screenshot.top})`,
    `Mouse absolute (${screenshot.mouseX}, ${screenshot.mouseY}), relative (${screenshot.relativeMouseX}, ${screenshot.relativeMouseY})`,
    `Captured ${new Date(screenshot.capturedAt).toLocaleString()}`
  ].join("\n");
}

export function WorkspacePanel({
  finalMessage,
  logs,
  selectedCategories,
  screenshot,
  status,
  statusMessage,
  onToggleCategory
}: WorkspacePanelProps) {
  const visibleLogs = logs.filter((entry) => selectedCategories.has(entry.category));

  return (
    <main className="workspace-panel">
      <section className="status-row">
        <span className="status-badge" data-status={status}>
          {status.toUpperCase()}
        </span>
        <p>{statusMessage}</p>
      </section>

      <section className="screen-card">
        <div className="card-header">
          <div>
            <div className="card-eyebrow">Live view</div>
            <h2>Latest screenshot</h2>
          </div>
          <div className="screen-meta screen-meta-prewrap">{screenMeta(screenshot)}</div>
        </div>
        <div className="screen-frame">
          {screenshot ? (
            <img src={screenshot.dataUrl} alt="Latest desktop screenshot" />
          ) : (
            <div className="screen-placeholder">
              <strong>Waiting for activity</strong>
              <p>
                Start the agent to stream screenshots, timeline events, and the final
                response into this panel.
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="bottom-grid">
        <div className="log-card">
          <div className="card-header">
            <div>
              <div className="card-eyebrow">Timeline</div>
              <h2>Agent activity</h2>
            </div>
          </div>
          <div className="timeline-filters">
            {TIMELINE_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                className="filter-chip"
                data-active={selectedCategories.has(category.id)}
                onClick={() => onToggleCategory(category.id)}
              >
                {category.label}
              </button>
            ))}
          </div>
          <div className="log-stream">
            {visibleLogs.length > 0 ? (
              visibleLogs.map((entry) => (
                <div key={entry.id} className={`log-item log-${entry.tone}`}>
                  <span className="log-time">{entry.timeLabel}</span>
                  <span>
                    <span className="log-category">{entry.category}</span>
                    <span className="log-message">{entry.message}</span>
                  </span>
                </div>
              ))
            ) : (
              <div className="log-empty">
                Timeline entries will appear here once the run starts.
              </div>
            )}
          </div>
        </div>

        <div className="summary-card">
          <div className="card-header">
            <div>
              <div className="card-eyebrow">Outcome</div>
              <h2>Final response</h2>
            </div>
          </div>
          <div className="final-message">{finalMessage}</div>
        </div>
      </section>
    </main>
  );
}
