// First-run tour (Ali 2026-12-13, direction A "Spotlight", docs/mockups/release-tour-a.png). The window dims except
// the control being explained, which gets a yellow ring; a card under it holds the sentence, the step count, Skip
// tour, Back and Next. Shows once on a fresh install; About replays it. Escape or Skip ends it at any step, and the
// app behind stays as it was. Targets are found by data-tour; a target that is not on screen gets a centred card.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import "../styles/release.css";

export interface TourStep {
  /** data-tour values of the controls to ring (one ring around all of them). */
  targets: string[];
  text: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    targets: ["import"],
    text: "Start here. Import a PDF lab report, or drop one anywhere on the window.",
  },
  {
    targets: ["latest"],
    text: "Latest shows your newest results, each against its lab range.",
  },
  {
    targets: ["all-results", "timeline"],
    text: "All results and Timeline show how each test changed over time.",
  },
  {
    targets: ["ask"],
    text: "Ask my records answers questions about your own results.",
  },
  {
    targets: ["profile"],
    text: "Profiles, Settings, backups and About are in this menu. You can replay this tour from About.",
  },
];

const RING_PAD = 4;
const CARD_WIDTH = 340;
const GAP = 14;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function targetBox(step: TourStep): Box | null {
  const boxes = step.targets
    .map((t) =>
      document
        .querySelector<HTMLElement>(`[data-tour="${t}"]`)
        ?.getBoundingClientRect(),
    )
    .filter((r): r is DOMRect => !!r && r.width > 0 && r.height > 0);
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  const right = Math.max(...boxes.map((b) => b.right));
  const bottom = Math.max(...boxes.map((b) => b.bottom));
  return {
    left: left - RING_PAD,
    top: top - RING_PAD,
    width: right - left + 2 * RING_PAD,
    height: bottom - top + 2 * RING_PAD,
  };
}

export function Tour({
  onEnd,
  steps = TOUR_STEPS,
}: {
  onEnd: () => void;
  steps?: TourStep[];
}) {
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [, setTick] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const textId = "tour" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const step = steps[i];
  const last = i === steps.length - 1;

  // The app behind can't be clicked or tabbed into while the tour is open; focus goes back where it was after.
  useEffect(() => {
    const app = document.querySelector<HTMLElement>(".app");
    const opener = document.activeElement as HTMLElement | null;
    app?.setAttribute("inert", "");
    // The targets are in the header: start from the top of the page.
    window.scrollTo(0, 0);
    return () => {
      app?.removeAttribute("inert");
      if (opener?.isConnected) opener.focus?.();
    };
  }, []);

  const measure = useCallback(() => setBox(targetBox(step)), [step]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const onResize = (): void => {
      measure();
      setTick((t) => t + 1);
    };
    window.addEventListener("resize", onResize);
    // The page can still scroll under the overlay (wheel, Page Down): the ring follows its control.
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [measure]);
  // Escape ends the tour wherever focus is (a click on the dimmed window leaves it on the page body).
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  useEffect(() => {
    const onDocKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      endRef.current();
    };
    document.addEventListener("keydown", onDocKey);
    return () => document.removeEventListener("keydown", onDocKey);
  }, []);
  useEffect(() => next.current?.focus(), [i]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Tab") {
      // Focus stays inside the card.
      const items = Array.from(
        card.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ??
          [],
      );
      const k = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      items[(k + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    }
  };

  const vw = window.innerWidth;
  const cardW = Math.min(CARD_WIDTH, vw - 32);
  const placed = box !== null;
  const cardLeft = placed
    ? Math.max(
        16,
        Math.min(box.left + box.width / 2 - cardW / 2, vw - cardW - 16),
      )
    : (vw - cardW) / 2;
  // A short or zoomed window (the header wraps): the card never runs off the bottom; it scrolls inside if it must.
  const vh = window.innerHeight;
  const cardTop = Math.min(
    placed ? box.top + box.height + GAP : 96,
    Math.max(16, vh - 220),
  );
  const under = placed && cardTop === box.top + box.height + GAP;
  const arrowLeft = under
    ? Math.max(18, Math.min(box.left + box.width / 2 - cardLeft, cardW - 18))
    : null;

  return createPortal(
    <div
      className="tour"
      onKeyDown={onKey}
      // A click on the dimmed window keeps focus in the card.
      onMouseDown={(e) => {
        if (!card.current?.contains(e.target as Node)) e.preventDefault();
      }}
    >
      {placed ? (
        <div
          className="tour-ring"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="tour-dim" aria-hidden="true" />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-label="Getting around HealthLine"
        aria-describedby={textId}
        style={{ left: cardLeft, top: cardTop, width: cardW }}
      >
        {arrowLeft !== null && (
          <span
            className="tour-arrow"
            style={{ left: arrowLeft }}
            aria-hidden="true"
          />
        )}
        <div className="tour-body" style={{ maxHeight: vh - cardTop - 16 }}>
          <p id={textId} className="tour-text" aria-live="polite">
            {step.text}
          </p>
          <div className="tour-count">
            <span>
              Step {i + 1} of {steps.length}
            </span>
            <span className="tour-dots" aria-hidden="true">
              {steps.map((_, k) => (
                <span
                  key={k}
                  className={k === i ? "tour-dot is-current" : "tour-dot"}
                />
              ))}
            </span>
          </div>
          <div className="tour-buttons">
            <button
              type="button"
              className="link-button tour-skip"
              onClick={onEnd}
            >
              Skip tour
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={i === 0}
              onClick={() => setI(i - 1)}
            >
              Back
            </button>
            <button
              ref={next}
              type="button"
              className="btn btn-primary"
              onClick={() => (last ? onEnd() : setI(i + 1))}
            >
              {last ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
