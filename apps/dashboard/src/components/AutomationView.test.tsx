import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { AutomationView } from "./AutomationView";
import { describeCron, type Channel, type Job } from "@/lib/automation";

const TYPES = [
  {
    job_type: "scale",
    label: "Scale application",
    needs_application: true,
    description: "Sets the replica count.",
    params: { desired_replicas: "int" },
  },
  {
    job_type: "digest",
    label: "Send digest",
    needs_application: false,
    description: "Summary of recent activity.",
    params: { days: "int" },
  },
];

function job(over: Partial<Job> = {}): Job {
  return {
    id: "j-1",
    name: "Nightly backup check",
    job_type: "digest",
    application_id: null,
    application_name: null,
    params: { days: 7 },
    cron: "0 2 * * *",
    timezone: "UTC",
    enabled: true,
    next_run_at: "2099-01-01T02:00:00Z",
    upcoming: [],
    last_run_at: null,
    last_status: null,
    last_message: null,
    ...over,
  };
}

function channel(over: Partial<Channel> = {}): Channel {
  return {
    id: "c-1",
    name: "Ops Slack",
    channel_type: "slack",
    enabled: true,
    config: { url: "https://hooks.slack.com/…xxxx" },
    last_status: null,
    last_error: null,
    last_sent_at: null,
    created_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

interface State {
  jobs: Job[];
  channels: Channel[];
  rules: unknown[];
}

type Reply = { ok: boolean; status?: number; body: unknown };

function stub(state: State, extra?: (url: string, init?: RequestInit) => Reply | undefined) {
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url);
    let r: Reply | undefined = extra?.(path, init);
    if (!r) {
      if (path.includes("/automation/job-types")) r = { ok: true, body: TYPES };
      else if (path.includes("/automation/cron-preview")) {
        const bad = decodeURIComponent(path).includes("expression=nonsense");
        r = {
          ok: true,
          body: bad
            ? { valid: false, error: "Expected 5 fields", next_runs: [] }
            : { valid: true, error: null, next_runs: ["2099-01-01T02:00:00Z"] },
        };
      } else if (path.endsWith("/automation/jobs") && method === "GET")
        r = { ok: true, body: state.jobs };
      else if (path.includes("/automation/jobs")) r = { ok: true, body: job() };
      else if (path.endsWith("/applications"))
        r = { ok: true, body: [{ id: "app-1", name: "shop" }] };
      else if (path.endsWith("/notification-channels") && method === "GET")
        r = { ok: true, body: state.channels };
      else if (path.includes("/notification-channels/events"))
        r = {
          ok: true,
          body: { events: [{ event: "incident.opened", meaning: "An incident opened" }] },
        };
      else if (path.includes("/notification-channels/rules/all"))
        r = { ok: true, body: state.rules };
      else if (path.includes("/deliveries/recent")) r = { ok: true, body: [] };
      else r = { ok: true, body: {} };
    }
    const response = {
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 400),
      json: async () => r!.body,
      clone: () => response,
    };
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderView(roles: string[] = ["Administrator"]) {
  return render(
    <CurrentUserProvider user={{ id: "u1", username: "bob", roles }}>
      <AutomationView />
    </CurrentUserProvider>,
  );
}

function callsTo(fetchMock: ReturnType<typeof vi.fn>, fragment: string, method = "GET"): any[][] {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).includes(fragment) && (init?.method ?? "GET") === method,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("describeCron", () => {
  it.each([
    ["*/15 * * * *", "Every 15 minutes"],
    ["* * * * *", "Every minute"],
    ["0 */6 * * *", "Every 6 hours"],
    ["30 2 * * *", "Daily at 02:30"],
    ["0 8 * * 1-5", "Weekdays at 08:00"],
    ["0 9 * * 1", "Weekly on Monday at 09:00"],
    ["0 3 1 * *", "Monthly on the 1st at 03:00"],
    ["0 3 22 * *", "Monthly on the 22nd at 03:00"],
    ["0 0 1 1 *", "Custom schedule"],
    ["nonsense", "Custom schedule"],
  ])("%s -> %s", (expr, expected) => {
    expect(describeCron(expr)).toBe(expected);
  });
});

describe("AutomationView jobs", () => {
  it("lists jobs with the schedule in words and the raw cron", async () => {
    stub({ jobs: [job()], channels: [], rules: [] });
    renderView();
    expect(await screen.findByText("Nightly backup check")).toBeInTheDocument();
    expect(screen.getByText("Daily at 02:00")).toBeInTheDocument();
    expect(screen.getByText(/0 2 \* \* \*/)).toBeInTheDocument();
  });

  it("creates a scale job with the right request body", async () => {
    const fetchMock = stub({ jobs: [], channels: [], rules: [] });
    renderView();
    await screen.findByText(/no scheduled jobs yet/i);
    fireEvent.click(screen.getByRole("button", { name: /add job/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Night scale" } });
    fireEvent.change(within(dialog).getByLabelText("Job type"), { target: { value: "scale" } });
    fireEvent.change(within(dialog).getByLabelText("Application"), { target: { value: "app-1" } });
    fireEvent.change(within(dialog).getByLabelText(/desired replicas/i), {
      target: { value: "4" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Every weekday at 08:00" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /create job/i }));

    await waitFor(() => expect(callsTo(fetchMock, "/automation/jobs", "POST")).toHaveLength(1));
    const body = JSON.parse(callsTo(fetchMock, "/automation/jobs", "POST")[0]![1].body);
    expect(body).toEqual({
      name: "Night scale",
      job_type: "scale",
      application_id: "app-1",
      params: { desired_replicas: 4 },
      cron: "0 8 * * 1-5",
      timezone: "UTC",
      enabled: true,
    });
    expect(await screen.findByText(/job "night scale" created/i)).toBeInTheDocument();
  });

  it("shows the next runs and an error for a bad cron expression", async () => {
    stub({ jobs: [], channels: [], rules: [] });
    renderView();
    await screen.findByText(/no scheduled jobs yet/i);
    fireEvent.click(screen.getByRole("button", { name: /add job/i }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/next runs/i)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/cron expression/i), {
      target: { value: "nonsense" },
    });
    expect(await within(dialog).findByText("Expected 5 fields")).toBeInTheDocument();
  });

  it("closes the dialog with Escape", async () => {
    stub({ jobs: [], channels: [], rules: [] });
    renderView();
    await screen.findByText(/no scheduled jobs yet/i);
    fireEvent.click(screen.getByRole("button", { name: /add job/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the result of Run now with an approval link", async () => {
    const fetchMock = stub({ jobs: [job()], channels: [], rules: [] }, (url, init) => {
      if (url.includes("/run") && init?.method === "POST")
        return {
          ok: true,
          body: {
            id: "r-1",
            started_at: "2026-01-01T00:00:00Z",
            finished_at: null,
            status: "waiting_approval",
            message: "Waiting for approval",
            result: { approval_id: "ap-9" },
            triggered_by: "bob",
          },
        };
      return undefined;
    });
    renderView();
    await screen.findByText("Nightly backup check");
    fireEvent.click(screen.getByRole("button", { name: /run nightly backup check now/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/automation/jobs/j-1/run", "POST")).toHaveLength(1),
    );
    const link = await screen.findByRole("link", { name: /open approval request/i });
    expect(link).toHaveAttribute("href", "/approvals?id=ap-9");
  });

  it("toggles enabled with a PATCH", async () => {
    const fetchMock = stub({ jobs: [job()], channels: [], rules: [] });
    renderView();
    await screen.findByText("Nightly backup check");
    fireEvent.click(screen.getByRole("switch", { name: /enable nightly backup check/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/automation/jobs/j-1", "PATCH")).toHaveLength(1),
    );
    expect(JSON.parse(callsTo(fetchMock, "/automation/jobs/j-1", "PATCH")[0]![1].body)).toEqual({
      enabled: false,
    });
  });

  it("is read-only without the manage permission", async () => {
    stub({ jobs: [job()], channels: [channel()], rules: [] });
    renderView(["Viewer"]);
    await screen.findByText("Nightly backup check");
    expect(screen.queryByRole("button", { name: /add job/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /run .* now/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^edit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^delete/i })).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /enable nightly/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("tab", { name: /channels/i }));
    await screen.findByText("Ops Slack");
    expect(screen.queryByRole("button", { name: /add channel/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add rule/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^test/i })).not.toBeInTheDocument();
  });
});

describe("AutomationView channels", () => {
  async function openChannels(state: State, extra?: Parameters<typeof stub>[1]) {
    window.history.replaceState({}, "", "/automation?tab=channels");
    const fetchMock = stub(state, extra);
    renderView();
    await screen.findByRole("button", { name: /add channel/i });
    return fetchMock;
  }

  it("creates a slack channel", async () => {
    const fetchMock = await openChannels({ jobs: [], channels: [], rules: [] });
    fireEvent.click(screen.getByRole("button", { name: /add channel/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Team Slack" } });
    fireEvent.change(within(dialog).getByLabelText("Channel type"), { target: { value: "slack" } });
    const url = within(dialog).getByLabelText(/incoming-webhook url/i);
    expect(url).toHaveAttribute("type", "password");
    fireEvent.change(url, { target: { value: "https://hooks.slack.com/services/T/B/x" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /add channel/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/notification-channels", "POST")).toHaveLength(1),
    );
    expect(JSON.parse(callsTo(fetchMock, "/notification-channels", "POST")[0]![1].body)).toEqual({
      name: "Team Slack",
      channel_type: "slack",
      config: { url: "https://hooks.slack.com/services/T/B/x" },
      enabled: true,
    });
  });

  it("creates an email channel with a recipient list", async () => {
    const fetchMock = await openChannels({ jobs: [], channels: [], rules: [] });
    fireEvent.click(screen.getByRole("button", { name: /add channel/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Ops mail" } });
    fireEvent.change(within(dialog).getByLabelText(/smtp host/i), {
      target: { value: "smtp.example.com" },
    });
    fireEvent.change(within(dialog).getByLabelText(/from address/i), {
      target: { value: "healer@example.com" },
    });
    fireEvent.change(within(dialog).getByLabelText(/send to/i), {
      target: { value: "a@example.com, b@example.com" },
    });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "s3cret" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /add channel/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/notification-channels", "POST")).toHaveLength(1),
    );
    expect(JSON.parse(callsTo(fetchMock, "/notification-channels", "POST")[0]![1].body)).toEqual({
      name: "Ops mail",
      channel_type: "email",
      config: {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
        from_addr: "healer@example.com",
        to_addrs: ["a@example.com", "b@example.com"],
        password: "s3cret",
      },
      enabled: true,
    });
  });

  it("reports a successful and a failed channel test", async () => {
    let ok = true;
    await openChannels({ jobs: [], channels: [channel()], rules: [] }, (url, init) => {
      if (url.includes("/test") && init?.method === "POST")
        return {
          ok: true,
          body: ok ? { ok: true, error: null } : { ok: false, error: "401 unauthorized" },
        };
      return undefined;
    });
    await screen.findByText("Ops Slack");
    fireEvent.click(screen.getByRole("button", { name: /test ops slack/i }));
    expect(await screen.findByText(/test message delivered/i)).toBeInTheDocument();
    ok = false;
    fireEvent.click(screen.getByRole("button", { name: /test ops slack/i }));
    expect(await screen.findByText(/test failed: 401 unauthorized/i)).toBeInTheDocument();
  });

  it("does not pre-fill secrets when editing", async () => {
    await openChannels({
      jobs: [],
      channels: [
        channel({ channel_type: "webhook", config: { url: "https://x/…abcd", signed: true } }),
      ],
      rules: [],
    });
    await screen.findByText("Ops Slack");
    fireEvent.click(screen.getByRole("button", { name: /edit ops slack/i }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(/webhook url/i)).toHaveValue("");
    expect(within(dialog).getByLabelText(/signing secret/i)).toHaveValue("");
  });

  it("creates a rule", async () => {
    const fetchMock = await openChannels({ jobs: [], channels: [channel()], rules: [] });
    await screen.findByText("Ops Slack");
    fireEvent.click(screen.getByRole("button", { name: /add rule/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "incident.opened" }));
    fireEvent.change(within(dialog).getByLabelText(/minimum severity/i), {
      target: { value: "critical" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /add rule/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/notification-channels/rules", "POST")).toHaveLength(1),
    );
    expect(
      JSON.parse(callsTo(fetchMock, "/notification-channels/rules", "POST")[0]![1].body),
    ).toEqual({
      channel_id: "c-1",
      event_pattern: "incident.opened",
      min_severity: "critical",
      enabled: true,
    });
  });
});
