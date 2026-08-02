import React, { useEffect, useState } from "react";
import logo from "./assets/loads4less-logo.png";
import { api } from "./api";
import {
  signIn,
  signUp,
  confirmSignUp,
  resendConfirmationCode,
  signOut,
  getCurrentSession,
} from "./auth";

/* ---------------------------------------------------------------
   Tiny hand-rolled router — this app only ever has two real entry
   points (an invite link, or a bookmarked login) plus one dashboard,
   so pulling in react-router for that would be more machinery than
   the problem needs.
---------------------------------------------------------------- */
function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to) => {
    window.history.pushState({}, "", to);
    setPath(to);
  };
  return [path, navigate];
}

const STAGE_LABELS = { 1: "Survey", 2: "Quote", 3: "Scheduled", 4: "In progress", 5: "Invoiced", 6: "Closed" };

function QuoteStatusBadge({ status }) {
  if (status === "accepted") return <span className="badge badge-teal">Confirmed</span>;
  if (status === "declined") return <span className="badge badge-rust">Declined</span>;
  if (status === "sent") return <span className="badge badge-amber">Awaiting your review</span>;
  return <span className="badge badge-navy">{STAGE_LABELS[status] || status}</span>;
}

function Header({ authUser, onSignOut }) {
  return (
    <div className="header">
      <img src={logo} alt="Loads4Less" />
      {authUser && (
        <button className="btn-link" onClick={onSignOut}>Sign out</button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------
   Invite claim — set password, verify email, link to the client
   record the invite was issued for, then land in the dashboard.
---------------------------------------------------------------- */
function InviteClaim({ token, authUser, setAuthUser, onDone }) {
  const [invite, setInvite] = useState(undefined); // undefined=loading
  const [step, setStep] = useState("password"); // password | confirm | existing
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getInvite(token).then(setInvite).catch(() => setInvite({ valid: false, reason: "not_found" }));
  }, [token]);

  const finishClaim = async (idToken, user) => {
    await api.claim(idToken, token);
    setAuthUser(user);
    onDone();
  };

  const handleSetPassword = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < 10) return setError("Password must be at least 10 characters.");
    if (password !== confirmPassword) return setError("Passwords don't match.");
    setBusy(true);
    try {
      await signUp(invite.email, password);
      setStep("confirm");
    } catch (err) {
      if (err.code === "UsernameExistsException") {
        setStep("existing");
      } else {
        setError(err.message || "Something went wrong.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCode = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await confirmSignUp(invite.email, code.trim());
      const user = await signIn(invite.email, password);
      await finishClaim(user.idToken, user);
    } catch (err) {
      setError(err.message || "That code didn't work — check your email and try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleExistingLogin = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const user = await signIn(invite.email, loginPassword);
      await finishClaim(user.idToken, user);
    } catch (err) {
      setError(err.message || "That password didn't work.");
    } finally {
      setBusy(false);
    }
  };

  if (invite === undefined) {
    return <div className="center-screen"><p className="muted">Loading your invite…</p></div>;
  }

  if (!invite.valid) {
    const reason = invite.reason === "already_claimed"
      ? "This invite has already been used — try logging in instead."
      : invite.reason === "expired"
      ? "This invite link has expired. Get in touch with the office and we'll send you a new one."
      : "This invite link isn't valid.";
    return (
      <div className="center-screen">
        <div className="card" style={{ maxWidth: 420 }}>
          <h1>Invite not available</h1>
          <p>{reason}</p>
          {invite.reason === "already_claimed" && (
            <button className="btn btn-primary" onClick={() => onDone(true)}>Go to login</button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="center-screen">
      <div className="card" style={{ maxWidth: 420, width: "100%" }}>
        <div className="step-dots">
          <div className={`step-dot ${step !== "confirm" ? "active" : ""}`} />
          <div className={`step-dot ${step === "confirm" ? "active" : ""}`} />
        </div>
        <h1>Hi {invite.clientName || "there"}</h1>
        <p style={{ marginBottom: 20 }}>
          {invite.jobTitle ? `Your quote for "${invite.jobTitle}" is ready.` : "Your quote is ready."} Set up your account to view it, adjust it, and confirm your booking.
        </p>

        {error && <div className="error-banner">{error}</div>}

        {step === "password" && (
          <form onSubmit={handleSetPassword}>
            <div className="field">
              <label>Email</label>
              <input value={invite.email} readOnly />
            </div>
            <div className="field">
              <label>Set a password</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" required />
            </div>
            <div className="field">
              <label>Confirm password</label>
              <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
            </div>
            <button className="btn btn-primary" disabled={busy}>{busy ? "Creating account…" : "Continue"}</button>
          </form>
        )}

        {step === "confirm" && (
          <form onSubmit={handleConfirmCode}>
            <p className="muted" style={{ marginBottom: 14 }}>We've emailed a 6-digit code to {invite.email}.</p>
            <div className="field">
              <label>Verification code</label>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" required />
            </div>
            <button className="btn btn-primary" disabled={busy}>{busy ? "Verifying…" : "Verify & continue"}</button>
            <div style={{ textAlign: "center", marginTop: 12 }}>
              <button type="button" className="btn-link" onClick={() => resendConfirmationCode(invite.email)}>Resend code</button>
            </div>
          </form>
        )}

        {step === "existing" && (
          <form onSubmit={handleExistingLogin}>
            <p className="muted" style={{ marginBottom: 14 }}>You already have a portal account for {invite.email} — log in to link this quote to it.</p>
            <div className="field">
              <label>Password</label>
              <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} required />
            </div>
            <button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Log in"}</button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   Login — returning clients with more than one job over time.
---------------------------------------------------------------- */
function Login({ onSignedIn }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const user = await signIn(email.trim(), password);
      onSignedIn(user);
    } catch (err) {
      setError(err.message || "Couldn't sign you in — check your details and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <div className="card" style={{ maxWidth: 380, width: "100%" }}>
        <h1>Welcome back</h1>
        <p style={{ marginBottom: 20 }}>Log in to view your quote and booking.</p>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Log in"}</button>
        </form>
        <p className="faint" style={{ marginTop: 16 }}>
          No account yet? You'll need the invite link the office emailed you along with your quote.
        </p>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   Job detail — quote total, inventory with remove-to-reduce, and
   the one-way "confirm booking" action.
---------------------------------------------------------------- */
function JobDetail({ jobId, idToken, onBack }) {
  const [job, setJob] = useState(undefined);
  const [error, setError] = useState("");
  const [busyItem, setBusyItem] = useState(null);
  const [accepting, setAccepting] = useState(false);

  const load = () => api.job(idToken, jobId).then(setJob).catch((err) => setError(err.message));

  useEffect(() => { load(); }, [jobId]);

  const handleRemove = async (itemId) => {
    setBusyItem(itemId);
    setError("");
    try {
      const updated = await api.removeItem(idToken, jobId, itemId);
      setJob(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyItem(null);
    }
  };

  const handleAccept = async () => {
    setAccepting(true);
    setError("");
    try {
      const updated = await api.accept(idToken, jobId);
      setJob(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setAccepting(false);
    }
  };

  if (job === undefined) return <p className="muted">Loading…</p>;
  if (!job) return null;

  const canEdit = job.quote_status === "sent" || job.quote_status === "declined";
  const total = Number(job.quote_total) || 0;
  const cuft = Number(job.cubic_ft) || 0;

  return (
    <div>
      <button className="btn-link back-link" onClick={onBack}>&larr; All jobs</button>
      <h1>{job.title}</h1>
      <p className="muted" style={{ marginBottom: 16 }}>{job.from_address} &rarr; {job.to_address}</p>

      {error && <div className="error-banner">{error}</div>}

      <div className="total-box">
        <div className="label">Your quote total</div>
        <div className="amount">£{total.toFixed(2)}</div>
        <div className="faint" style={{ color: "#8FA0C6" }}>{cuft.toLocaleString()} cu ft · inc. VAT</div>
      </div>

      {job.quote_status === "accepted" && (
        <div className="card" style={{ background: "var(--teal-soft)", border: "none", marginBottom: 14 }}>
          <div style={{ color: "var(--teal)", fontWeight: 700, fontSize: 13 }}>Booking confirmed</div>
          <p className="muted" style={{ margin: "4px 0 0" }}>This quote is locked in. To change anything now, please contact the office directly.</p>
        </div>
      )}

      {job.quote_status === "declined" && (
        <div className="card" style={{ background: "var(--rust-soft)", border: "none", marginBottom: 14 }}>
          <div style={{ color: "var(--rust)", fontWeight: 700, fontSize: 13 }}>Marked as declined</div>
          <p className="muted" style={{ margin: "4px 0 0" }}>You can still adjust items and confirm below if you've changed your mind.</p>
        </div>
      )}

      <div className="card">
        <h2>What's included</h2>
        <p className="muted" style={{ marginBottom: 10 }}>
          {canEdit ? "Remove anything you don't need moved — your total updates automatically." : "This list is locked now your booking is confirmed."}
        </p>
        {(job.inventory || []).length === 0 && <p className="faint">No items on file yet.</p>}
        {(job.inventory || []).map((item) => (
          <div key={item.id} className="item-row">
            <span>
              {item.item_name}{item.qty > 1 ? ` ×${item.qty}` : ""} <span className="faint">— {item.room}</span>
              {item.packing_category === "fragile" && <span className="badge badge-rust" style={{ marginLeft: 8 }}>Fragile — we'll pack this</span>}
              {item.packing_category === "self_packed" && <span className="badge badge-teal" style={{ marginLeft: 8 }}>You're packing this</span>}
            </span>
            {canEdit && (
              <button
                className="btn-link"
                style={{ color: "var(--rust)" }}
                disabled={busyItem === item.id}
                onClick={() => handleRemove(item.id)}
              >
                {busyItem === item.id ? "Removing…" : "Remove"}
              </button>
            )}
          </div>
        ))}
      </div>

      {canEdit && (
        <div style={{ marginTop: 16 }}>
          <button className="btn btn-primary" disabled={accepting} onClick={handleAccept}>
            {accepting ? "Confirming…" : "Confirm this booking"}
          </button>
          <p className="faint" style={{ marginTop: 8, textAlign: "center" }}>
            Confirming locks in this total and books your move — you won't be able to make further changes here afterwards.
          </p>
        </div>
      )}
    </div>
  );
}

function Dashboard({ authUser, onSignOut }) {
  const [me, setMe] = useState(undefined);
  const [selectedJobId, setSelectedJobId] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.me(authUser.idToken).then(setMe).catch((err) => setError(err.message));
  }, [authUser.idToken]);

  return (
    <>
      <Header authUser={authUser} onSignOut={onSignOut} />
      <div className="main">
        {error && <div className="error-banner">{error}</div>}
        {selectedJobId ? (
          <JobDetail jobId={selectedJobId} idToken={authUser.idToken} onBack={() => setSelectedJobId(null)} />
        ) : (
          <>
            <h1>{me?.client?.name ? `Hi ${me.client.name}` : "Your moves"}</h1>
            <p style={{ marginBottom: 16 }}>Everything we've quoted for you, in one place.</p>
            <div className="card">
              {me === undefined && <p className="muted">Loading…</p>}
              {me && me.jobs.length === 0 && <p className="muted">Nothing here yet — once the office sends you a quote, it'll show up here.</p>}
              {me && me.jobs.map((job) => (
                <div key={job.id} className="job-row" onClick={() => setSelectedJobId(job.id)}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{job.title}</div>
                    <div className="faint">{job.from_address}{job.to_address ? ` → ${job.to_address}` : ""}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>£{Number(job.quote_total || 0).toFixed(2)}</div>
                    <QuoteStatusBadge status={job.quote_status} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}

export default function App() {
  const [path, navigate] = usePath();
  const [authUser, setAuthUser] = useState(undefined); // undefined=loading, null=signed out

  useEffect(() => {
    getCurrentSession().then(setAuthUser);
  }, []);

  const inviteMatch = path.match(/^\/invite\/([^/]+)/);

  if (inviteMatch) {
    return (
      <div className="shell">
        <Header authUser={null} />
        <InviteClaim
          token={inviteMatch[1]}
          authUser={authUser}
          setAuthUser={setAuthUser}
          onDone={() => navigate("/")}
        />
      </div>
    );
  }

  if (authUser === undefined) {
    return <div className="shell" />;
  }

  if (authUser === null) {
    return (
      <div className="shell">
        <Header authUser={null} />
        <Login onSignedIn={setAuthUser} />
      </div>
    );
  }

  return (
    <div className="shell">
      <Dashboard
        authUser={authUser}
        onSignOut={() => { signOut(); setAuthUser(null); navigate("/"); }}
      />
    </div>
  );
}
