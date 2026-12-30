import type { ReactNode } from "react";
import g from "@/components/glance.module.css";

/* The welcome page's "at a glance" figures: four light cards, each in its own
   colour with a drawing of what the figure means. The drawings are decorative
   (aria-hidden); the figure, label and caption carry the meaning. */

function PortsVisual() {
  // A server whose sockets are all shut, with one connection leaving it.
  return (
    <svg viewBox="0 0 160 72" className={g.svg}>
      <rect x="2" y="10" width="90" height="52" rx="9" className={g.chassis} />
      {[20, 39].map((y) =>
        [12, 32, 52, 72].map((x) => (
          <g key={`${x}-${y}`}>
            <rect x={x} y={y} width="12" height="13" rx="2.5" className={g.socket} />
            <rect x={x + 3} y={y + 2} width="6" height="2.5" rx="1" className={g.notch} />
          </g>
        )),
      )}
      <text x="100" y="27" className={g.svgLabel}>
        outbound
      </text>
      <path d="M94 36H150" className={g.wire} />
      <path d="M145 31l7 5-7 5" className={g.arrowHead} />
      <circle cx="98" cy="36" r="3.5" className={g.packet} />
    </svg>
  );
}

function HealthVisual() {
  // A ring that fills once every five seconds; each instance lights up on its own beat.
  const ticks = [0, 1, 2, 3, 4].map((k) => {
    const a = ((-90 + k * 72) * Math.PI) / 180;
    return {
      x1: 36 + 31.5 * Math.cos(a),
      y1: 36 + 31.5 * Math.sin(a),
      x2: 36 + 35 * Math.cos(a),
      y2: 36 + 35 * Math.sin(a),
    };
  });
  return (
    <svg viewBox="0 0 160 72" className={g.svg}>
      <circle cx="36" cy="36" r="27" className={g.track} />
      <circle
        cx="36"
        cy="36"
        r="27"
        pathLength={100}
        transform="rotate(-90 36 36)"
        className={g.sweep}
      />
      {ticks.map((t, k) => (
        <line key={k} {...t} className={g.tick} />
      ))}
      <path d="M23 37h6l3-7 5 14 3-7h9" className={g.ecg} />
      {[
        { y: 20, w: 54, delay: "-1s" },
        { y: 36, w: 40, delay: "-2.7s" },
        { y: 52, w: 48, delay: "-4.1s" },
      ].map((row) => (
        <g key={row.y}>
          <circle
            cx="88"
            cy={row.y}
            r="4"
            className={g.okDot}
            style={{ animationDelay: row.delay }}
          />
          <rect x="98" y={row.y - 3} width={row.w} height="6" rx="3" className={g.skeleton} />
        </g>
      ))}
    </svg>
  );
}

function Terminal({
  x,
  prompt,
  caretX,
  label,
}: {
  x: number;
  prompt: string;
  caretX: number;
  label: string;
}) {
  return (
    <g>
      <rect x={x} y="4" width="74" height="50" rx="7" className={g.win} />
      <path d={`M${x} 16H${x + 74}`} className={g.winRule} />
      {[0, 6, 12].map((dx) => (
        <circle key={dx} cx={x + 8 + dx} cy="10" r="1.8" className={g.winDot} />
      ))}
      <text x={x + 7} y="33" className={g.prompt}>
        {prompt}
      </text>
      <rect x={caretX} y="25.5" width="5" height="9" className={g.caret} />
      <rect x={x + 7} y="41" width="34" height="4" rx="2" className={g.skeleton} />
      <text x={x + 37} y="68" className={g.osLabel}>
        {label}
      </text>
    </g>
  );
}

function SystemsVisual() {
  // Two prompts: no vendor logos, just the shell each system greets you with.
  return (
    <svg viewBox="0 0 160 72" className={g.svg}>
      <Terminal x={2} prompt="PS C:\>" caretX={49} label="Windows" />
      <Terminal x={84} prompt="~$" caretX={104} label="Linux" />
    </svg>
  );
}

const HASHES = ["a3f9", "7c1e", "e04b", "9d52"];

function AuditVisual() {
  // A hash chain: each entry links to the last, and a new one is appended.
  return (
    <svg viewBox="0 0 160 72" className={g.svg}>
      {HASHES.map((hash, i) => {
        const x = 2 + i * 42;
        const last = i === HASHES.length - 1;
        return (
          <g key={hash} className={last ? g.append : undefined}>
            {i > 0 && (
              <>
                <path d={`M${x - 12} 25H${x}`} className={g.link} />
                <rect x={x - 10} y="22.5" width="8" height="5" rx="2.5" className={g.linkRing} />
              </>
            )}
            <rect
              x={x}
              y="10"
              width="30"
              height="30"
              rx="7"
              className={g.block}
              style={{ animationDelay: `${i * 0.35}s` }}
            />
            <path d={`M${x + 9} 25l4 4 8-8`} className={g.check} />
            <text x={x + 15} y="56" className={g.hash}>
              {hash}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

type Glance = {
  tone: "violet" | "teal" | "blue" | "green";
  tag: string;
  figure: string;
  label: string;
  caption: string;
  visual: ReactNode;
};

const GLANCES: Glance[] = [
  {
    tone: "violet",
    tag: "01 · Network",
    figure: "0",
    label: "inbound ports opened",
    caption: "The agent dials out to the control plane. Nothing on your server listens for Uptend.",
    visual: <PortsVisual />,
  },
  {
    tone: "teal",
    tag: "02 · Health",
    figure: "5s",
    label: "health-check loop",
    caption:
      "The health monitor wakes every five seconds and checks each instance on its own schedule.",
    visual: <HealthVisual />,
  },
  {
    tone: "blue",
    tag: "03 · Platforms",
    figure: "2",
    label: "operating systems",
    caption: "Windows and Linux servers, managed side by side from one console.",
    visual: <SystemsVisual />,
  },
  {
    tone: "green",
    tag: "04 · Audit",
    figure: "100%",
    label: "actions audited",
    caption: "Every administrative action lands in a hash-chained, tamper-evident audit log.",
    visual: <AuditVisual />,
  },
];

export function GlanceStats() {
  return (
    <div className={g.band}>
      <div className={g.head}>
        <span className={g.kicker}>At a glance</span>
        <p className={g.lead}>Four numbers that sum up how Uptend looks after your servers.</p>
      </div>
      <ul className={g.grid}>
        {GLANCES.map((item) => (
          <li key={item.tag} className={`${g.cell} ${g[item.tone]}`}>
            <span className={g.tag}>{item.tag}</span>
            <div className={g.visual} aria-hidden="true">
              {item.visual}
            </div>
            <p className={g.figure}>
              <b>{item.figure}</b>
              <span>{item.label}</span>
            </p>
            <p className={g.caption}>{item.caption}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
