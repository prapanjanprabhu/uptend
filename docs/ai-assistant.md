# AI operations assistant

The assistant explains an incident and suggests what to do about it. It is
optional, off by default, and built so that a wrong or manipulated answer cannot
change anything.

## What it can and cannot do

- **Read-only.** It is given one incident: the title, severity and timeline; the
  instance's status and recent health checks; the last few deployments and
  releases; the server's latest load; and, if allowed, the tail of the
  application's error log. It has no tools and no network path to your servers.
- **Redacted.** Stored secret values and credential-shaped text (passwords,
  tokens, connection strings) are removed from everything it sees, using the same
  redaction as the log viewer.
- **Untrusted input.** Log lines are written by applications and users and can
  contain text that looks like instructions. The prompt says so, and the answer is
  validated against a fixed JSON shape; anything outside it (an unknown action, a
  missing summary) is rejected, not shown.
- **Suggestions only, from a fixed list:** `restart`, `rollback`, `scale_up`,
  `investigate`, `none`.
- **Never acts.** A suggestion becomes a real action only when a person presses
  *Request approval*. That creates an approval request (`origin = ai`) which a
  second person must approve (`docs/approvals.md`). Healer chooses the
  parameters — a restart targets the incident's own instance, a rollback goes to
  the release Healer finds, a scale-up adds one instance within the configured
  maximum. The model cannot name a release, an instance or a number.

## Configuration

`Settings → AI assistant` (Administrator, `manage_ai`):

| Setting | Notes |
| --- | --- |
| Provider | **Anthropic** (Claude) or **OpenAI-compatible** — OpenAI, or a local server such as Ollama (`http://localhost:11434/v1`) so nothing leaves your network |
| Model | any model your provider offers |
| API key | encrypted at rest, never returned, can be removed; not needed for local servers |
| Include logs / max lines | turn logs off to send only structured incident data |

The key travels only in a request header to the configured address (private and
loopback addresses are allowed, the cloud metadata address is not). *Test
connection* sends a one-word request to prove the key, model and address work.

## Use

On an incident page press **Analyse with AI**. The result — summary, likely causes
with confidence and evidence, recommended actions — is stored with the model name
and token counts, and an `ai_analysis` event is added to the incident's timeline.
Asking again within 15 seconds is refused. Each analysis is also in the audit log
(`ai.analysis_created`) with token usage but never the content.

## Honest limits

It can be wrong, and it only sees what Healer recorded. It is a faster way to
read an incident, not a substitute for the person approving the action.
