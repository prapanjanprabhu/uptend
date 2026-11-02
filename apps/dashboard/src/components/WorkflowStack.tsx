import { CheckCircledIcon } from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

const STEPS = [
  {
    title: "Enroll a server",
    text: "Register a Windows or Linux host and run the one-time command it shows you. The agent connects outward to Sentrix, so no inbound ports are opened.",
    points: [
      "One-time enrollment token",
      "Outbound secure WebSocket",
      "Works on Windows and Linux",
    ],
    file: "terminal",
    code: "$ healer-agent enroll \\\n    --token ••••-••••\n\n✓ agent connected\n✓ heartbeat every 5s",
  },
  {
    title: "Connect your application",
    text: "Point Sentrix at a folder or Git repository and describe it in a small healer.yaml. It is validated before anything is deployed.",
    points: [
      "Folder, Git, Dockerfile or image",
      "Validation before release",
      "Secrets stay encrypted",
    ],
    file: "healer.yaml",
    code: "name: erp-web\nadapter: linux-docker\ndomain:\n  hostname: erp.example.com\nhealth:\n  path: /health",
  },
  {
    title: "Deploy a release",
    text: "Choose how many instances to run. Sentrix starts the new release beside the old one and switches traffic only once it is healthy.",
    points: ["Blue-green switching", "Set the instance count", "Instant rollback if needed"],
    file: "deployment",
    code: "✓ release 2.4.1 built\n✓ 3/3 instances started\n✓ health checks passing\n✓ traffic switched",
  },
  {
    title: "Watch it heal itself",
    text: "Health checks run continuously. A failed instance is restarted or replaced automatically, and you are alerted only if recovery fails.",
    points: [
      "Continuous health checks",
      "Automatic restart or replace",
      "Alerts only when it matters",
    ],
    file: "health log",
    code: "09:41:02  erp-web#2  failed\n09:41:03  restarting…\n09:41:07  erp-web#2  healthy ✓",
  },
];

/** Four cards that stack on top of each other as the page scrolls: each card
 * sticks a little lower than the previous one, so the earlier steps stay
 * visible as a growing pile. Pure CSS (position: sticky), no scripting. */
export function WorkflowStack() {
  return (
    <div className={w.stack}>
      {STEPS.map((step, i) => (
        <article
          key={step.title}
          className={w.stackCard}
          style={{ ["--i" as string]: i }}
          data-tone={i}
        >
          <span className={w.stackWatermark} aria-hidden="true">
            {i + 1}
          </span>
          <div className={w.stackText}>
            <span className={w.stackPill}>
              Step {i + 1} <i>of {STEPS.length}</i>
            </span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
            <ul>
              {step.points.map((point) => (
                <li key={point}>
                  <CheckCircledIcon /> {point}
                </li>
              ))}
            </ul>
          </div>
          <div className={w.stackVisual} aria-hidden="true">
            <div className={w.stackChrome}>
              <i />
              <i />
              <i />
              <span>{step.file}</span>
            </div>
            <pre>{step.code}</pre>
          </div>
        </article>
      ))}
    </div>
  );
}
