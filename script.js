"use strict";

/* ==========================================================
   Configuration
   ========================================================== */
const API_BASE = "http://127.0.0.1:8000";
const REQUEST_TIMEOUT_MS = 20000;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 84; // matches r="84" in index.html
const MAX_SCORE = 10;

/* Validation rules mirror the Pydantic StudentData model */
const FIELD_RULES = {
  age:                     { label: "Age",                    type: "int",   min: 10, max: 100 },
  gender:                  { label: "Gender",                 type: "choice" },
  country:                 { label: "Country",                type: "text" },
  academic_level:          { label: "Academic level",         type: "choice" },
  most_used_platform:      { label: "Most used platform",     type: "choice" },
  purpose_of_use:          { label: "Main purpose",           type: "choice" },
  avg_daily_usage_hours:   { label: "Daily usage",            type: "float", min: 0, max: 24 },
  daily_unlocks:           { label: "Phone unlocks per day",  type: "int",   min: 0 },
  study_hours:             { label: "Study time",             type: "float", min: 0, max: 24 },
  physical_activity_hours: { label: "Physical activity",      type: "float", min: 0, max: 24 },
  sleep_hours_per_night:   { label: "Sleep per night",        type: "float", min: 0, max: 24 },
  stress_level:            { label: "Stress level",           type: "choice" },
};

/* ==========================================================
   DOM references
   ========================================================== */
const form        = document.getElementById("predict-form");
const submitBtn   = document.getElementById("submit-btn");
const submitLabel = submitBtn.querySelector(".btn-label");
const resetBtn    = document.getElementById("reset-btn");
const banner      = document.getElementById("form-banner");

const states = {
  empty:   document.getElementById("state-empty"),
  loading: document.getElementById("state-loading"),
  result:  document.getElementById("state-result"),
  error:   document.getElementById("state-error"),
};

const resultPanel   = document.getElementById("result-panel");
const gauge         = document.getElementById("gauge");
const gaugeProgress = document.getElementById("gauge-progress");
const scoreValue    = document.getElementById("score-value");
const resultNote    = document.getElementById("result-note");
const errorTitle    = document.getElementById("error-title");
const errorMessage  = document.getElementById("error-message");

document.getElementById("api-base-label").textContent = API_BASE;

const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ==========================================================
   UI state helpers
   ========================================================== */
function showState(name) {
  resultPanel.dataset.state = name;
  Object.entries(states).forEach(([key, el]) => {
    el.hidden = key !== name;
    el.classList.toggle("reveal", key === name && name !== "loading");
  });
}

function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  submitBtn.classList.toggle("loading", isLoading);
  submitLabel.textContent = isLoading ? "Predicting…" : "Predict score";
}

function showBanner(message) {
  banner.textContent = message;
  banner.hidden = false;
}

function clearErrors() {
  banner.hidden = true;
  banner.textContent = "";
  form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
  form.querySelectorAll(".error").forEach((p) => (p.textContent = ""));
}

function setFieldError(name, message) {
  const slot = form.querySelector(`[data-error-for="${name}"]`);
  if (!slot) return false;
  slot.textContent = message;
  slot.closest(".field")?.classList.add("invalid");
  return true;
}

function focusFirstInvalid() {
  const field = form.querySelector(".field.invalid");
  const control = field?.querySelector("input, select");
  if (control) control.focus({ preventScroll: false });
}

/* ==========================================================
   Validation and payload
   ========================================================== */
function readValue(name) {
  const rule = FIELD_RULES[name];
  if (rule.type === "choice" && form.elements[name] instanceof RadioNodeList) {
    return form.elements[name].value;
  }
  return form.elements[name].value.trim();
}

function validateAndBuildPayload() {
  const payload = {};
  const errors = {};

  for (const [name, rule] of Object.entries(FIELD_RULES)) {
    const raw = readValue(name);

    if (raw === "") {
      errors[name] = rule.type === "choice"
        ? `Choose an option for ${rule.label.toLowerCase()}.`
        : `${rule.label} is required.`;
      continue;
    }

    if (rule.type === "text") {
      payload[name] = raw;
      continue;
    }

    if (rule.type === "choice") {
      payload[name] = raw;
      continue;
    }

    const num = Number(raw);
    if (!Number.isFinite(num)) {
      errors[name] = `${rule.label} must be a number.`;
      continue;
    }
    if (rule.type === "int" && !Number.isInteger(num)) {
      errors[name] = `${rule.label} must be a whole number.`;
      continue;
    }
    if (rule.min !== undefined && num < rule.min) {
      errors[name] = `${rule.label} must be at least ${rule.min}.`;
      continue;
    }
    if (rule.max !== undefined && num > rule.max) {
      errors[name] = `${rule.label} must be ${rule.max} or less.`;
      continue;
    }
    payload[name] = num;
  }

  return { payload, errors };
}

/* ==========================================================
   API call
   ========================================================== */
class ApiError extends Error {
  constructor(kind, message, details) {
    super(message);
    this.kind = kind;       // "validation" | "server" | "network" | "timeout" | "response"
    this.details = details; // FastAPI "detail" array for validation errors
  }
}

async function requestPrediction(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${API_BASE}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new ApiError("timeout", "The server took too long to respond. Try again in a moment.");
    }
    throw new ApiError(
      "network",
      `Could not reach the API at ${API_BASE}. Check that the backend is running (py -m uvicorn main:app --reload).`
    );
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    /* body may be empty or not JSON */
  }

  if (response.status === 422) {
    throw new ApiError("validation", "The server rejected some of the values.", body?.detail);
  }

  if (!response.ok) {
    const detail = typeof body?.detail === "string" ? ` (${body.detail})` : "";
    throw new ApiError(
      "server",
      response.status >= 500
        ? `The server hit an error while predicting${detail}. Check the backend terminal for the traceback.`
        : `The request failed with status ${response.status}${detail}.`
    );
  }

  const score = body?.predicted_mental_health_score;
  if (typeof score !== "number" || !Number.isFinite(score)) {
    throw new ApiError("response", "The server replied, but the response did not include a valid score.");
  }
  return score;
}

/* ==========================================================
   Rendering results
   ========================================================== */
function describeScore(score) {
  if (score >= 7.5) return "This is in the higher part of the scale, which indicates better mental wellbeing.";
  if (score >= 5.5) return "This is in the middle of the scale.";
  return "This is in the lower part of the scale, which indicates weaker mental wellbeing.";
}

function animateScore(target) {
  const clamped = Math.min(Math.max(target, 0), MAX_SCORE);
  const targetOffset = GAUGE_CIRCUMFERENCE * (1 - clamped / MAX_SCORE);
  resultPanel.style.setProperty("--brain-level", (0.45 + 0.55 * (clamped / MAX_SCORE)).toFixed(2));

  gaugeProgress.style.strokeDasharray = GAUGE_CIRCUMFERENCE;
  gaugeProgress.style.strokeDashoffset = GAUGE_CIRCUMFERENCE;
  gauge.setAttribute("aria-label", `Predicted score ${target.toFixed(2)} out of ${MAX_SCORE}`);

  if (prefersReducedMotion) {
    gaugeProgress.style.strokeDashoffset = targetOffset;
    scoreValue.textContent = target.toFixed(2);
    return;
  }

  // Force a reflow so the CSS transition runs from the empty ring
  void gaugeProgress.getBoundingClientRect();
  gaugeProgress.style.strokeDashoffset = targetOffset;

  const duration = 1100;
  const start = performance.now();
  function tick(now) {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    scoreValue.textContent = (target * eased).toFixed(2);
    if (t < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function showResult(score) {
  resultNote.textContent = describeScore(score);
  showState("result");
  animateScore(score);
  scrollResultIntoViewOnSmallScreens();
}

function showApiError(title, message) {
  errorTitle.textContent = title;
  errorMessage.textContent = message;
  showState("error");
  scrollResultIntoViewOnSmallScreens();
}

function scrollResultIntoViewOnSmallScreens() {
  if (window.matchMedia("(max-width: 900px)").matches) {
    document.querySelector(".result-panel").scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }
}

/* Map FastAPI 422 details onto the form fields */
function applyServerValidation(details) {
  let unmapped = [];

  if (Array.isArray(details)) {
    details.forEach((item) => {
      const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
      const message = item.msg || "Invalid value.";
      if (!(field in FIELD_RULES && setFieldError(field, capitalize(message)))) {
        unmapped.push(message);
      }
    });
  }

  showBanner(
    unmapped.length
      ? `The server rejected the request: ${unmapped.join("; ")}`
      : "The server rejected some values. Check the highlighted fields."
  );
  focusFirstInvalid();
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? "" : ".");
}

/* ==========================================================
   Event handlers
   ========================================================== */
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  const { payload, errors } = validateAndBuildPayload();
  const errorNames = Object.keys(errors);

  if (errorNames.length) {
    errorNames.forEach((name) => setFieldError(name, errors[name]));
    showBanner(
      errorNames.length === 1
        ? "One field needs your attention."
        : `${errorNames.length} fields need your attention.`
    );
    focusFirstInvalid();
    return;
  }

  setLoading(true);
  showState("loading");

  try {
    const score = await requestPrediction(payload);
    showResult(score);
  } catch (err) {
    if (err instanceof ApiError && err.kind === "validation") {
      showState("empty");
      applyServerValidation(err.details);
    } else if (err instanceof ApiError) {
      const titles = {
        network: "Can't reach the server",
        timeout: "Request timed out",
        server: "Server error",
        response: "Unexpected response",
      };
      showApiError(titles[err.kind] || "Something went wrong", err.message);
    } else {
      console.error(err);
      showApiError("Something went wrong", "An unexpected error occurred. Please try again.");
    }
  } finally {
    setLoading(false);
  }
});

resetBtn.addEventListener("click", () => {
  form.reset();
  clearErrors();
  showState("empty");
});

/* Clear a field's error as soon as the person edits it */
form.addEventListener("input", (event) => {
  const field = event.target.closest(".field");
  if (!field || !field.classList.contains("invalid")) return;
  field.classList.remove("invalid");
  const slot = field.querySelector(".error");
  if (slot) slot.textContent = "";
});
