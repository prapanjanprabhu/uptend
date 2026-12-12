"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { errorDetail, recoveryCodesText, type MfaSetup, type MfaStatus } from "@/lib/security";
import { CopyButton } from "@/components/CopyButton";
import { MfaPolicyBanner } from "@/components/MfaPolicyBanner";
import styles from "./security.module.css";
import { SkeletonLines } from "@/components/Skeleton";

type Dialog = "disable" | "regenerate" | null;

export function SecuritySettings() {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  // Recovery codes live only in component state, never in storage.
  const [codes, setCodes] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/auth/mfa/status");
      if (!response.ok) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setStatus(await response.json());
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function startSetup() {
    setBusy(true);
    setError(null);
    const response = await apiFetch("/auth/mfa/setup", { method: "POST" });
    setBusy(false);
    if (!response.ok) {
      setError(await errorDetail(response, "Could not start setup."));
      return;
    }
    setSetup(await response.json());
  }

  if (loadError) {
    return (
      <div className="uptend-error" role="alert">
        Could not load your two-step sign-in status.
      </div>
    );
  }
  if (!status) return <SkeletonLines />;

  // Freshly issued codes are shown before anything else, exactly once.
  if (codes) {
    return (
      <div className={styles.page}>
        <RecoveryCodes
          codes={codes}
          onDone={() => {
            setCodes(null);
            setSetup(null);
            void load();
          }}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <MfaPolicyBanner setupRequired={status.setup_required && !status.enabled} />

      <div className="uptend-card">
        <div className="uptend-card-title">Two-step sign-in</div>
        <p className="uptend-card-description">
          Status:{" "}
          <span className={`${styles.status} ${status.enabled ? styles.on : styles.off}`}>
            {status.enabled ? "On" : "Off"}
          </span>
        </p>
        {status.enabled ? (
          <>
            <p className="uptend-card-description">
              {status.recovery_codes_remaining} recovery{" "}
              {status.recovery_codes_remaining === 1 ? "code" : "codes"} remaining.
            </p>
            <div className={styles.row}>
              <button type="button" onClick={() => setDialog("regenerate")}>
                Regenerate recovery codes
              </button>
              <button
                type="button"
                className="uptend-btn-danger"
                onClick={() => setDialog("disable")}
              >
                Turn off two-step sign-in
              </button>
            </div>
          </>
        ) : !setup ? (
          <>
            <p className="uptend-card-description">
              Protect your account with a code from an authenticator app (such as Aegis, 1Password
              or Google Authenticator) in addition to your password.
            </p>
            {error && (
              <div className="uptend-error" role="alert">
                {error}
              </div>
            )}
            <div className={styles.row}>
              <button type="button" onClick={startSetup} disabled={busy}>
                {busy ? "Starting…" : "Set up two-step sign-in"}
              </button>
            </div>
          </>
        ) : null}
      </div>

      {!status.enabled && setup && (
        <EnrolPanel
          setup={setup}
          onCancel={() => setSetup(null)}
          onEnabled={(newCodes) => setCodes(newCodes)}
        />
      )}

      {dialog && (
        <CodeDialog
          kind={dialog}
          onCancel={() => setDialog(null)}
          onDone={(newCodes) => {
            setDialog(null);
            if (newCodes) setCodes(newCodes);
            else void load();
          }}
        />
      )}
    </div>
  );
}

function EnrolPanel({
  setup,
  onCancel,
  onEnabled,
}: {
  setup: MfaSetup;
  onCancel: () => void;
  onEnabled: (codes: string[]) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    import("qrcode")
      .then((mod) => mod.toString(setup.otpauth_uri, { type: "svg", margin: 0 }))
      .then((svg) => {
        if (!cancelled) setQr(svg);
      })
      .catch(() => {
        // The secret and link below still work without a QR code.
      });
    return () => {
      cancelled = true;
    };
  }, [setup.otpauth_uri]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await apiFetch("/auth/mfa/enable", {
      method: "POST",
      body: JSON.stringify({ code: code.replace(/\s+/g, "") }),
    });
    setBusy(false);
    if (!response.ok) {
      setError(await errorDetail(response, "That code did not match. Try the next one."));
      return;
    }
    const body = await response.json();
    onEnabled(body.recovery_codes);
  }

  return (
    <div className="uptend-card">
      <div className="uptend-card-title">Set up an authenticator app</div>
      <ol className="uptend-card-description" style={{ paddingLeft: 18 }}>
        <li>Scan the QR code with your authenticator app, or enter the secret manually.</li>
        <li>Type the 6-digit code the app shows to finish.</li>
      </ol>

      {qr && (
        <div
          className={styles.qr}
          role="img"
          aria-label="QR code for your authenticator app"
          // Rendered by the qrcode library from our own otpauth URI.
          dangerouslySetInnerHTML={{ __html: qr }}
        />
      )}

      <div className="uptend-field-label">Secret</div>
      <div className={styles.copyBox}>
        <code aria-label="Authenticator secret">{setup.secret}</code>
        <CopyButton text={setup.secret} label="Copy secret" />
      </div>
      <p className={styles.hint}>
        <a href={setup.otpauth_uri}>Open in your authenticator app</a> (on this device)
      </p>

      <form onSubmit={submit}>
        <label className="uptend-field">
          6-digit code
          <input
            type="text"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <div className="uptend-error" role="alert" hidden={!error}>
          {error}
        </div>
        <div className={styles.row}>
          <button type="submit" disabled={busy || code.replace(/\s+/g, "").length < 6}>
            {busy ? "Verifying…" : "Verify and turn on"}
          </button>
          <button type="button" className="uptend-ghost-button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  function download() {
    const blob = new Blob([recoveryCodesText(codes)], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "uptend-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="uptend-card">
      <div className="uptend-card-title">Save your recovery codes</div>
      <div className="uptend-issue uptend-issue-warning" role="alert">
        These codes are shown only once. Each can be used one time if you lose your authenticator.
        Store them somewhere safe.
      </div>
      <ul className={styles.codes} aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className={styles.row}>
        <CopyButton text={codes.join("\n")} label="Copy codes" />
        <button type="button" className="uptend-ghost-button" onClick={download}>
          Download (.txt)
        </button>
        <button type="button" onClick={onDone}>
          I have saved these
        </button>
      </div>
    </div>
  );
}

function CodeDialog({
  kind,
  onCancel,
  onDone,
}: {
  kind: "disable" | "regenerate";
  onCancel: () => void;
  onDone: (codes: string[] | null) => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const disabling = kind === "disable";

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await apiFetch(disabling ? "/auth/mfa/disable" : "/auth/mfa/recovery-codes", {
      method: "POST",
      body: JSON.stringify({ password, code: code.trim() }),
    });
    setBusy(false);
    if (!response.ok) {
      setError(
        response.status === 403
          ? await errorDetail(response, "Your role must keep two-step sign-in on.")
          : await errorDetail(response, "Could not confirm. Check your password and code."),
      );
      return;
    }
    onDone(disabling ? null : (await response.json()).recovery_codes);
  }

  return (
    <div className="uptend-modal-overlay" role="presentation" onClick={onCancel}>
      <form
        className="uptend-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mfa-dialog-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
        onSubmit={submit}
      >
        <h3 id="mfa-dialog-title">
          {disabling ? "Turn off two-step sign-in?" : "Regenerate recovery codes"}
        </h3>
        <p className="uptend-card-description">
          {disabling
            ? "Your account will only need a password to sign in."
            : "This replaces all of your existing recovery codes."}{" "}
          Confirm with your password and a current code.
        </p>
        <label className="uptend-field">
          Password
          <input
            ref={firstRef}
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="uptend-field">
          Current code
          <input
            type="text"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <div className="uptend-error" role="alert" hidden={!error}>
          {error}
        </div>
        <div className="uptend-modal-actions">
          <button type="button" className="uptend-ghost-button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className={disabling ? "uptend-btn-danger" : undefined}
            disabled={busy || !password || !code.trim()}
          >
            {busy ? "Working…" : disabling ? "Turn off" : "Regenerate"}
          </button>
        </div>
      </form>
    </div>
  );
}
