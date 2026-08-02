// Loads4Less public site — "Get a quote" form submission.
// No auth: POST /public/enquiries and POST /public/enquiries/notify are
// both deliberately unauthenticated routes. The first (data-api Lambda)
// writes to `leads`, never the `clients` table office staff use. The
// second (notify-api Lambda, a separate function with no VPC/DB access —
// see infra/terraform/lambda_notify.tf for why) sends the confirmation +
// office-notification emails. They're two separate calls rather than one
// route doing both because the DB-writing Lambda has no internet access
// by design, and email needs SES, a public API — so it can't send email
// itself. The lead is safely recorded either way; email is best-effort on
// top, not on the critical path.

const API_BASE = "https://iqzuxu2hue.execute-api.eu-west-2.amazonaws.com";

document.getElementById("year").textContent = new Date().getFullYear();

const form = document.getElementById("quote-form");
const errorBox = document.getElementById("quote-error");
const submitBtn = document.getElementById("quote-submit");
const successPanel = document.getElementById("quote-success");
const successName = document.getElementById("success-name");
const successEmail = document.getElementById("success-email");
const anotherBtn = document.getElementById("quote-another");

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  // Required fields are enforced natively via `required` attributes in the
  // HTML now that there are enough of them to make hand-rolled checks
  // unwieldy — the browser blocks submission (and shows its own inline
  // errors) before this handler runs if any are empty.
  const data = Object.fromEntries(new FormData(form).entries());

  submitBtn.disabled = true;
  errorBox.textContent = "";

  try {
    const res = await fetch(`${API_BASE}/public/enquiries`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      const message = (() => {
        try {
          return JSON.parse(raw).error || "Something went wrong — please try again.";
        } catch {
          return "Something went wrong — please try again.";
        }
      })();
      throw new Error(message);
    }

    // Best-effort — the enquiry is already safely saved regardless of
    // whether this succeeds, so failures here are swallowed rather than
    // shown as an error to someone whose enquiry actually went through.
    fetch(`${API_BASE}/public/enquiries/notify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    }).catch(() => {});

    successName.textContent = data.firstName || "";
    successEmail.textContent = data.email || "you";
    form.hidden = true;
    successPanel.hidden = false;
    successPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    errorBox.textContent = err.message || "Something went wrong — please try again.";
  } finally {
    submitBtn.disabled = false;
  }
});

anotherBtn.addEventListener("click", () => {
  form.reset();
  form.hidden = false;
  successPanel.hidden = true;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
});
