import React, { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Search, Plus, ChevronRight, ChevronLeft, Users, Truck, FileText,
  Receipt, CheckCircle2, MapPin, Clock, AlertTriangle, ArrowLeft,
  Building2, User, Phone, Mail, Calendar, CreditCard, History, Ruler,
  ClipboardList, Boxes, Route, LayoutGrid, LayoutDashboard, Camera, LogOut, Lock,
  UserCog, Trash2, Ban, RotateCcw, Inbox, ChevronDown, MessageSquare,
  ArrowUpRight, ArrowDownLeft, XCircle, X, Sparkles, PlayCircle, Wand2, Menu,
  Copy, GripVertical
} from "lucide-react";
import { signIn, signOut, getCurrentSession, completeNewPassword } from "./auth";
import { api } from "./api";
import logo from "./assets/loads4less-logo.png";
import realLiving1 from "./assets/ai-demo/living-1.jpg";
import realLiving2 from "./assets/ai-demo/living-2.jpg";
import realLiving3 from "./assets/ai-demo/living-3.jpg";
import realOffice1 from "./assets/ai-demo/office-1.jpg";
import realOffice2 from "./assets/ai-demo/office-2.jpg";
import realOffice3 from "./assets/ai-demo/office-3.jpg";

/* ---------------------------------------------------------------
   DESIGN TOKENS
   Restrained, console-grade palette: near-white surfaces, one brand
   blue (from the Loads4Less logo) for structure and primary actions,
   and colour reserved for status meaning (amber = in progress, teal =
   closed/success, rust = flagged) rather than decoration. Sidebar and
   chrome are neutral, not a solid colour block — the aim is something
   that reads like a serious operations console, not a marketing page.
---------------------------------------------------------------- */
const C = {
  bg: "#F7F8FA",
  surface: "#FFFFFF",
  surfaceSunk: "#F4F5F7",
  ink: "#171B23",
  inkMuted: "#5B6472",
  inkFaint: "#98A2B3",
  navy: "#1D3E9C",
  navySoft: "#3459C7",
  navyFaint: "#EBF0FC",
  amber: "#B45309",
  amberSoft: "#FBEEDC",
  teal: "#0E7C5D",
  tealSoft: "#E4F3ED",
  rust: "#C0362C",
  rustSoft: "#FBEAE8",
  border: "#E5E8EC",
  borderStrong: "#CFD5DD",
};

/* ---------------------------------------------------------------
   LIFECYCLE DEFINITIONS
---------------------------------------------------------------- */
const STAGES = ["Survey", "Quote", "Scheduled", "In Progress", "Invoiced", "Closed"];

const CREW_STEPS = [
  { label: "Review job", icon: ClipboardList },
  { label: "Check out packing materials", icon: Boxes },
  { label: "Leave depot", icon: Truck },
  { label: "Arrive at pickup address", icon: MapPin },
  { label: "Leave pickup address", icon: MapPin },
  { label: "Take payment", icon: CreditCard },
  { label: "Arrive at delivery address", icon: MapPin },
  { label: "Leave delivery address", icon: MapPin },
  { label: "Job complete", icon: CheckCircle2 },
];

// Shared item -> cubic ft lookup so volume is calculated the same way
// regardless of who's entering it. Client-side constant for now, not a DB
// table — matches architecture doc Section 7's intent (a shared catalogue)
// without building full catalogue CRUD before there's a second consumer
// (crew app / client portal) that would actually need it server-side too.
const ITEM_CATALOGUE = [
  { name: "3-seat sofa", cuft: 55 },
  { name: "2-seat sofa", cuft: 40 },
  { name: "Armchair", cuft: 20 },
  { name: "Coffee table", cuft: 12 },
  { name: "TV unit", cuft: 18 },
  { name: "Bookcase", cuft: 15 },
  { name: "Dining table + 4 chairs", cuft: 38 },
  { name: "Dining table + 6 chairs", cuft: 48 },
  { name: "Box (small)", cuft: 2 },
  { name: "Box (medium)", cuft: 3 },
  { name: "Box (large)", cuft: 4.5 },
  { name: "Double bed + mattress", cuft: 45 },
  { name: "Single bed + mattress", cuft: 30 },
  { name: "Wardrobe", cuft: 30 },
  { name: "Chest of drawers", cuft: 20 },
  { name: "Washing machine", cuft: 18 },
  { name: "Fridge freezer", cuft: 30 },
  { name: "Desk", cuft: 15 },
  { name: "Office chair", cuft: 8 },
];

// Per-item, not a job-level flag — mirrors what a crew actually needs to
// know walking into a room: most furniture needs no wrapping at all, boxes
// the client fills themselves need no crew time either, and glass/mirrors/
// pictures need bubble wrap and a slower hand. Kept separate from the
// existing "Full packing materials" quote modifier in QuoteView, which is
// a flat whole-job surcharge, not a per-item plan.
const PACKING_CATEGORIES = [
  { value: "none", label: "No packaging", bg: C.navyFaint, fg: C.navySoft },
  { value: "self_packed", label: "Self-packed", bg: C.tealSoft, fg: C.teal },
  { value: "fragile", label: "Fragile — special packing", bg: C.rustSoft, fg: C.rust },
];
const PACKING_BY_VALUE = Object.fromEntries(PACKING_CATEGORIES.map((p) => [p.value, p]));

// A tiny standalone copy-to-clipboard icon button — one per MoveMan field
// rather than one button per item. MoveMan is several separate boxes
// (description, packaging, qty, cubic ft), not one text field, so a single
// combined string just meant Adam had to manually split it apart again
// before pasting. Each button copies exactly the one value it sits next
// to, and flashes its own checkmark independently of the others.
function FieldCopyButton({ value, title }) {
  const [copied, setCopied] = useState(false);

  const handleClick = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // Clipboard access denied/unavailable — nothing useful to recover
      // into here, the button just silently doesn't flash.
    }
  };

  return (
    <button
      onClick={handleClick}
      title={title}
      className="shrink-0 inline-flex items-center justify-center rounded"
      style={{ width: 18, height: 18, color: copied ? C.teal : C.navySoft, background: copied ? C.tealSoft : "transparent" }}
    >
      {copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
    </button>
  );
}

// A warm, on-brand opening reply, not a generic autoresponder — this is
// the part that's genuinely AI-drafted in the real Phase-1 design (see the
// systems roadmap); here it's a template standing in for that call so the
// review-and-send experience can be demoed end to end without Bedrock
// actually wired up yet. Deliberately nudges toward a video survey next,
// which is what the second half of this demo shows arriving already done.
function draftReplyForLead(lead) {
  const name = lead.first_name || "there";
  const service = (lead.service_type || "your move").toLowerCase();
  const route = lead.pickup_postcode && lead.delivery_postcode
    ? `moving from ${lead.pickup_postcode} to ${lead.delivery_postcode}` + (lead.moving_date ? `, around ${lead.moving_date}` : "")
    : null;
  return {
    subject: `Re: Your ${service} enquiry — Loads4Less`,
    body: [
      `Hi ${name},`,
      "",
      `Thanks for getting in touch about ${service} — sorry for the short delay in getting back to you.`,
      "",
      route
        ? `I can see you're ${route}. To put together an accurate quote without needing to send someone out, would a quick video walkthrough of the rooms work for you? Takes about five minutes on your phone.`
        : "To put together an accurate quote without needing to send someone out, would a quick video walkthrough of the rooms work for you? Takes about five minutes on your phone.",
      "",
      "Let me know a good time and I'll send the link over.",
      "",
      "Speak soon,",
      "The Loads4Less team",
    ].join("\n"),
  };
}

// Stand-in for what Agent Core / Bedrock would hand back after actually
// processing a client's self-recorded video: a room-by-room item list with
// enough detail to build a real quote from, plus stills to review against.
// Two of these (grace-whitfield, daniel-osei) are illustrative — no real
// photos behind them, just a gradient placeholder — the third
// (real-photo-survey) is a genuine run of the vision model against actual
// room photos, kept alongside the illustrative ones so the "does this
// actually work" question has a real answer on the same screen. Everything
// downstream of "approve" (the client, the job, the inventory rows, the
// quote) is created for real through the same APIs the rest of the app
// already uses either way.
//
// Each room's items carry an explicit cuft/qty rather than looking one up
// from ITEM_CATALOGUE by name — the real-photo scenario has items (a
// sideboard, a wood burner, a pet cage) with no catalogue entry, so every
// scenario states its own numbers instead of only some of them being able
// to. `flagged` items (fixtures, live animals) start unticked — the model's
// own way of saying "a person should decide this one", not something it's
// confident is moving.
//
// A list rather than a single scenario: each entry disappears from the
// dashboard once its named client has actually been created (see
// pendingVideoDemos in DashboardView), the same way a real "review this AI
// draft" queue would drain as each one gets actioned — so there's more than
// one here to review, not just one that vanishes for good the first time
// it's approved.
const AI_VIDEO_DEMOS = [
  {
    id: "grace-whitfield",
    clientName: "Grace Whitfield",
    contactPhone: "07700 900552",
    email: "mark.denmar@gmail.com",
    fromAddress: "14 Elm Grove, Norwich, NR4 7TQ",
    toAddress: "8 Riverside Court, Cambridge, CB2 1TN",
    rooms: [
      {
        key: "living",
        label: "Living room",
        timestamp: "0:42",
        tone: "navy",
        items: [
          { name: "3-seat sofa", cuft: 55, qty: 1, packing: "none" },
          { name: "Coffee table", cuft: 12, qty: 1, packing: "none" },
          { name: "TV unit", cuft: 18, qty: 1, packing: "fragile" },
          { name: "Bookcase", cuft: 15, qty: 1, packing: "none" },
        ],
      },
      {
        key: "bedroom",
        label: "Main bedroom",
        timestamp: "1:15",
        tone: "amber",
        items: [
          { name: "Double bed + mattress", cuft: 45, qty: 1, packing: "none" },
          { name: "Wardrobe", cuft: 30, qty: 2, packing: "none" },
          { name: "Chest of drawers", cuft: 20, qty: 1, packing: "none" },
        ],
      },
      {
        key: "kitchen",
        label: "Kitchen",
        timestamp: "2:03",
        tone: "teal",
        items: [
          { name: "Fridge freezer", cuft: 30, qty: 1, packing: "none" },
          { name: "Washing machine", cuft: 18, qty: 1, packing: "none" },
          { name: "Box (large)", cuft: 4.5, qty: 2, packing: "self_packed" },
        ],
      },
    ],
  },
  {
    id: "daniel-osei",
    clientName: "Daniel Osei",
    contactPhone: "07822 341190",
    email: "mark.denmar@gmail.com",
    fromAddress: "22 Kirkstall Road, Leeds, LS4 2LB",
    toAddress: "5 Harbour View, Bristol, BS1 6XN",
    rooms: [
      {
        key: "office",
        label: "Home office",
        timestamp: "0:38",
        tone: "navy",
        items: [
          { name: "Desk", cuft: 15, qty: 1, packing: "none" },
          { name: "Office chair", cuft: 8, qty: 1, packing: "none" },
          { name: "Bookcase", cuft: 15, qty: 1, packing: "none" },
          { name: "Box (medium)", cuft: 3, qty: 1, packing: "self_packed" },
        ],
      },
      {
        key: "second-bedroom",
        label: "Second bedroom",
        timestamp: "1:22",
        tone: "amber",
        items: [
          { name: "Single bed + mattress", cuft: 30, qty: 1, packing: "none" },
          { name: "Wardrobe", cuft: 30, qty: 1, packing: "none" },
          { name: "Chest of drawers", cuft: 20, qty: 1, packing: "none" },
          { name: "Box (small)", cuft: 2, qty: 1, packing: "self_packed" },
        ],
      },
      {
        key: "dining",
        label: "Dining room",
        timestamp: "2:10",
        tone: "teal",
        items: [
          { name: "Dining table + 6 chairs", cuft: 48, qty: 1, packing: "none" },
          { name: "2-seat sofa", cuft: 40, qty: 1, packing: "none" },
          { name: "Box (large)", cuft: 4.5, qty: 1, packing: "self_packed" },
        ],
      },
    ],
  },
  {
    id: "real-photo-survey",
    clientName: "Sophie Hargreaves",
    contactPhone: "07713 205488",
    email: "mark.denmar@gmail.com",
    fromAddress: "9 Foxglove Close, Norwich, NR6 5PL",
    toAddress: "Redwood Barn, Church Lane, Diss, IP22 3ER",
    rooms: [
      {
        key: "living-dining",
        label: "Living & dining room",
        tone: "navy",
        photos: [realLiving1, realLiving2, realLiving3],
        items: [
          { name: "3-seat leather recliner sofa", cuft: 60, qty: 1, packing: "none" },
          { name: "Windsor accent chair", cuft: 8, qty: 1, packing: "none" },
          { name: "Farmhouse dining table", cuft: 40, qty: 1, packing: "none" },
          { name: "Dining chair (Windsor-style)", cuft: 8, qty: 4, packing: "none" },
          { name: "Glass-top coffee table", cuft: 15, qty: 1, packing: "fragile" },
          { name: "Freestanding bookcase", cuft: 15, qty: 1, packing: "none" },
          { name: "Wall-mounted TV (55\")", cuft: 10, qty: 1, packing: "fragile" },
          { name: "Pedestal fan", cuft: 2, qty: 1, packing: "none" },
          { name: "Flip-chart easel", cuft: 5, qty: 1, packing: "none" },
          { name: "Dog bed", cuft: 3, qty: 1, packing: "none" },
          { name: "Framed print", cuft: 1, qty: 2, packing: "fragile" },
          { name: "Wood-burning stove", cuft: 25, qty: 1, packing: "none", flagged: true, flagNote: "Fixed appliance — usually left in place, confirm with client" },
          { name: "Built-in alcove shelving", cuft: 15, qty: 1, packing: "none", flagged: true, flagNote: "Built-in — not moveable" },
          { name: "Ceiling light fitting", cuft: 1, qty: 2, packing: "fragile", flagged: true, flagNote: "Usually left for the buyer" },
        ],
      },
      {
        key: "home-office",
        label: "Home office",
        tone: "teal",
        photos: [realOffice1, realOffice2, realOffice3],
        items: [
          { name: "Dark wood sideboard", cuft: 35, qty: 1, packing: "none" },
          { name: "Wall mirror (large)", cuft: 6, qty: 1, packing: "fragile" },
          { name: "Corner desk", cuft: 20, qty: 1, packing: "none" },
          { name: "Writing desk", cuft: 25, qty: 1, packing: "none" },
          { name: "Monitor", cuft: 2, qty: 4, packing: "fragile" },
          { name: "Office chair", cuft: 8, qty: 2, packing: "none" },
          { name: "Robot vacuum", cuft: 2, qty: 1, packing: "none" },
          { name: "Box (misc/loose items)", cuft: 3, qty: 3, packing: "self_packed" },
          { name: "Small pet cage", cuft: 4, qty: 1, packing: "none", flagged: true, flagNote: "Live animal — confirm separate transport with client" },
          { name: "Pet cage/tank (large)", cuft: 10, qty: 1, packing: "none", flagged: true, flagNote: "Live animal — confirm separate transport with client" },
        ],
      },
    ],
  },
];

/* ---------------------------------------------------------------
   SMALL PRIMITIVES
---------------------------------------------------------------- */
function StageBadge({ stage, size = "md" }) {
  const label = STAGES[stage - 1];
  const isClosed = stage === 6;
  const isProgress = stage === 4;
  const bg = isClosed ? C.tealSoft : isProgress ? C.amberSoft : C.navyFaint;
  const fg = isClosed ? C.teal : isProgress ? C.amber : C.navySoft;
  const pad = size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-semibold font-mono tracking-wide ${pad}`}
      style={{ background: bg, color: fg }}
    >
      {isProgress && <span className="w-1.5 h-1.5 rounded-full" style={{ background: C.amber }} />}
      {label.toUpperCase()}
    </span>
  );
}

function StageTracker({ current, size = "lg" }) {
  const big = size === "lg";
  return (
    <div className="flex items-center w-full">
      {STAGES.map((s, i) => {
        const idx = i + 1;
        const done = idx < current;
        const active = idx === current;
        const future = idx > current;
        return (
          <React.Fragment key={s}>
            <div className="flex flex-col items-center" style={{ minWidth: big ? 84 : 60 }}>
              <div
                className={`rounded-full flex items-center justify-center font-semibold ${big ? "w-8 h-8 text-sm" : "w-6 h-6 text-[11px]"}`}
                style={{
                  background: done ? C.navy : active ? C.amber : C.surface,
                  color: done || active ? "#fff" : C.inkFaint,
                  border: future ? `2px solid ${C.border}` : "none",
                  boxShadow: active ? `0 0 0 4px ${C.amberSoft}` : "none",
                }}
              >
                {done ? <CheckCircle2 size={big ? 18 : 14} /> : idx}
              </div>
              <span
                className={`mt-1.5 font-mono ${big ? "text-[11px]" : "text-[10px]"} text-center`}
                style={{ color: active ? C.ink : C.inkFaint, fontWeight: active ? 700 : 500 }}
              >
                {s}
              </span>
            </div>
            {i < STAGES.length - 1 && (
              <div
                className="flex-1 rounded-full"
                style={{ height: 2, marginBottom: big ? 18 : 14, background: idx < current ? C.navy : C.border }}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function Card({ children, className = "", style = {}, onClick }) {
  return (
    <div
      className={`rounded-lg ${className}`}
      style={{
        background: C.surface,
        border: `1px solid ${C.border}`,
        boxShadow: "0 1px 2px rgba(23,27,35,0.04)",
        cursor: onClick ? "pointer" : undefined,
        ...style,
      }}
      onClick={onClick}
    >
      {children}
    </div>
  );
}

// "amber" is a legacy variant name from the original mockup — it now
// renders as the primary brand-blue treatment, same as "primary". Kept as
// a separate key rather than touched at every call site, since every
// primary CTA in the app was written as variant="amber".
function Button({ children, variant = "primary", icon: Icon, onClick, className = "", disabled = false }) {
  const styles = {
    primary: { background: C.navy, color: "#fff", border: `1px solid ${C.navy}` },
    amber: { background: C.navy, color: "#fff", border: `1px solid ${C.navy}` },
    ghost: { background: C.surface, color: C.ink, border: `1px solid ${C.border}` },
    danger: { background: C.rust, color: "#fff", border: `1px solid ${C.rust}` },
  };
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-sm font-semibold transition active:scale-[0.98] ${disabled ? "opacity-50 cursor-not-allowed" : "hover:opacity-90"} ${className}`}
      style={styles[variant]}
    >
      {Icon && <Icon size={15} />}
      {children}
    </button>
  );
}

function Field({ label, value, onChange, placeholder, icon: Icon, type = "text" }) {
  return (
    <div>
      <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>{label}</div>
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ border: `1px solid ${C.border}` }}>
        {Icon && <Icon size={14} style={{ color: C.inkFaint }} />}
        <input
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className="text-sm outline-none w-full bg-transparent"
          style={{ color: C.ink }}
        />
      </div>
    </div>
  );
}

// Locks background scroll while a full-screen modal (PhotoLightbox,
// CameraCaptureModal) is open. Without this, a touch-scroll gesture aimed
// at the modal can instead scroll the page underneath it — on some mobile
// browsers that visibly drags the whole layout out from under a `fixed`
// overlay, which is exactly what made the lightbox's own close/nav
// buttons hard to reach without scrolling first. Restores whatever the
// previous value actually was, not a hard-coded "", so this stays correct
// even if something else also touched body overflow.
function useBodyScrollLock() {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
}

// Full-screen in-app photo viewer — every photo click in this app opens
// this instead of a raw <a target="_blank">, which dumps the visitor onto
// a bare browser image page with no way back except the OS/browser back
// button. Swipe (touch), arrow keys, and on-screen prev/next all move
// between `urls`; Escape, the X, or tapping the backdrop close it back to
// whatever list was showing beneath.
//
// Rendered through a portal straight into document.body — not inline
// where it's used in the tree. A `fixed` element normally positions
// against the viewport, but ANY ancestor with a `transform`, `filter`,
// `perspective`, or `will-change` set quietly changes that to "positions
// against that ancestor instead", which is indistinguishable from a
// completely broken layout until you're the one holding the phone. The
// portal sidesteps the question entirely rather than requiring every
// future ancestor of a room card to stay free of those properties forever.
function PhotoLightbox({ urls, index, onClose, onNavigate }) {
  const touchStartX = useRef(null);
  useBodyScrollLock();

  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && urls.length > 1) onNavigate((index - 1 + urls.length) % urls.length);
      else if (e.key === "ArrowRight" && urls.length > 1) onNavigate((index + 1) % urls.length);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [index, urls.length, onClose, onNavigate]);

  const handleTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const handleTouchEnd = (e) => {
    if (touchStartX.current == null || urls.length <= 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) < 40) return;
    onNavigate(dx > 0 ? (index - 1 + urls.length) % urls.length : (index + 1) % urls.length);
  };

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{
        background: "rgba(10,12,16,0.6)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
        zIndex: 100,
        // dvh, not the 100% a bare "fixed inset-0" otherwise relies on —
        // same largest-possible-viewport problem as the image below, but
        // for the overlay itself: without this the whole modal (including
        // the close/nav buttons pinned to its edges) could render taller
        // than the real visible area on Android Chrome, pushing those
        // buttons below the fold with no way to reach them.
        height: "100dvh",
        width: "100dvw",
      }}
      onClick={onClose}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <button
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="absolute top-4 right-4 w-9 h-9 rounded-full flex items-center justify-center"
        style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
        aria-label="Close"
      >
        <X size={20} />
      </button>
      {urls.length > 1 && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); onNavigate((index - 1 + urls.length) % urls.length); }}
            className="absolute left-2 sm:left-4 w-10 h-10 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
            aria-label="Previous photo"
          >
            <ChevronLeft size={22} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onNavigate((index + 1) % urls.length); }}
            className="absolute right-2 sm:right-4 w-10 h-10 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
            aria-label="Next photo"
          >
            <ChevronRight size={22} />
          </button>
        </>
      )}
      <img
        src={urls[index]}
        alt=""
        onClick={(e) => e.stopPropagation()}
        className="rounded-lg select-none"
        // dvh/dvw, not vh/vw — on Android Chrome (and mobile Safari) a
        // plain vh is measured against the LARGEST possible viewport (as
        // if the address bar were hidden), not what's actually visible
        // right now. Sizing the image against that oversized reference
        // let it render taller than the real, currently-visible
        // viewport with no way to scroll to the cut-off part — dvh
        // tracks the actual visible viewport instead, avoiding that.
        // Capped further below the overlay's own 100dvh so the image
        // never touches the top/bottom buttons even on short screens.
        style={{ maxWidth: "90dvw", maxHeight: "78dvh", objectFit: "contain" }}
      />
      {urls.length > 1 && (
        <div
          className="absolute bottom-5 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold"
          style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
        >
          {index + 1} / {urls.length}
        </div>
      )}
    </div>,
    document.body
  );
}

// Small hook shared by every photo-thumbnail component below — owns which
// index (if any) is open in the PhotoLightbox, so each caller just needs
// `{lightbox}` in its JSX and `open(i)` on each thumbnail's onClick.
function usePhotoLightbox() {
  const [index, setIndex] = useState(null);
  return { index, open: setIndex, close: () => setIndex(null), navigate: setIndex };
}

// Shared by SurveyView and QuoteView — same job.photoUrls, same "nothing
// yet" placeholder either way, so it's one component rather than each
// screen growing its own copy of the empty-state grid.
function PhotoGrid({ urls, emptyLabel }) {
  const lb = usePhotoLightbox();
  if (!urls || urls.length === 0) {
    return (
      <div>
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="aspect-square rounded-lg flex items-center justify-center" style={{ background: C.navyFaint }}>
              <Camera size={16} style={{ color: C.inkFaint }} />
            </div>
          ))}
        </div>
        <p className="text-[11px] mt-2" style={{ color: C.inkFaint }}>{emptyLabel || "No photos on file yet."}</p>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      {urls.map((url, i) => (
        <button
          key={url}
          onClick={() => lb.open(i)}
          className="aspect-square rounded-lg overflow-hidden block"
          style={{ background: C.navyFaint }}
          title="Open photo"
        >
          <img src={url} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
        </button>
      ))}
      {lb.index !== null && <PhotoLightbox urls={urls} index={lb.index} onClose={lb.close} onNavigate={lb.navigate} />}
    </div>
  );
}

// Compact thumbnail row for a single room's photos (job_photos, room-
// tagged — see normalizeJob) — embedded inside that room's own card in
// SurveyView/SurveyorSurveyView, not a full PhotoGrid-style panel, since
// this sits alongside the item list and AI scanner rather than owning a
// whole card of its own. Renders nothing when the room has no photos yet
// rather than an empty-state placeholder — the "Take photo"/"Upload
// photos" buttons right below already make the affordance obvious.
function RoomPhotoStrip({ photos }) {
  const lb = usePhotoLightbox();
  if (!photos || photos.length === 0) return null;
  const urls = photos.map((p) => p.url);
  return (
    <div className="flex items-center gap-1.5 flex-wrap mt-3">
      {photos.map((p, i) => (
        <button
          key={p.id || p.url}
          onClick={() => lb.open(i)}
          className="w-12 h-12 rounded-md overflow-hidden block shrink-0"
          style={{ background: C.navyFaint, border: `1px solid ${C.border}` }}
          title="Open photo"
        >
          <img src={p.url} alt="" className="w-full h-full object-cover" />
        </button>
      ))}
      {lb.index !== null && <PhotoLightbox urls={urls} index={lb.index} onClose={lb.close} onNavigate={lb.navigate} />}
    </div>
  );
}

/* ---------------------------------------------------------------
   LOGIN
---------------------------------------------------------------- */
function LoginView({ onSignedIn }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pendingNewPasswordUser, setPendingNewPasswordUser] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSignIn = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const user = await signIn(email, password);
      onSignedIn(user);
    } catch (err) {
      if (err.code === "NEW_PASSWORD_REQUIRED") {
        setPendingNewPasswordUser(err.user);
      } else {
        setError(err.message || "Sign in failed");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleNewPassword = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const user = await completeNewPassword(pendingNewPasswordUser, newPassword);
      onSignedIn(user);
    } catch (err) {
      setError(err.message || "Could not set new password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen" style={{ background: C.bg }}>
      <Card className="p-8 w-full max-w-sm">
        <div className="flex flex-col items-center gap-3 mb-7">
          <img src={logo} alt="Loads4Less" className="h-11 w-auto" />
          <div className="font-mono text-[10px] tracking-wider" style={{ color: C.inkFaint }}>OPS CONSOLE</div>
        </div>

        {!pendingNewPasswordUser ? (
          <form onSubmit={handleSignIn} className="space-y-4">
            <Field label="EMAIL" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@loads4less.co.uk" icon={Mail} />
            <div>
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>PASSWORD</div>
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ border: `1px solid ${C.border}` }}>
                <Lock size={14} style={{ color: C.inkFaint }} />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="text-sm outline-none w-full bg-transparent"
                  style={{ color: C.ink }}
                />
              </div>
            </div>
            {error && <div className="text-[12px]" style={{ color: C.rust }}>{error}</div>}
            <Button variant="amber" className="w-full justify-center" disabled={busy || !email || !password}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleNewPassword} className="space-y-4">
            <p className="text-[13px]" style={{ color: C.inkMuted }}>
              First sign-in — set a new password for this account.
            </p>
            <div>
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>NEW PASSWORD</div>
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ border: `1px solid ${C.border}` }}>
                <Lock size={14} style={{ color: C.inkFaint }} />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="text-sm outline-none w-full bg-transparent"
                  style={{ color: C.ink }}
                />
              </div>
            </div>
            {error && <div className="text-[12px]" style={{ color: C.rust }}>{error}</div>}
            <Button variant="amber" className="w-full justify-center" disabled={busy || !newPassword}>
              {busy ? "Setting password…" : "Set password & sign in"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   SHELL: sidebar + topbar + breadcrumb
---------------------------------------------------------------- */
// Renders as a fixed 240px rail on desktop (md+) and a top bar + slide-in
// drawer on narrower screens — the survey feature (see SurveyorSurveyView)
// is meant to be used one-handed on a phone/tablet in a customer's home,
// where a permanently-docked 240px column would eat most of the viewport.
function Sidebar({ view, userEmail, isAdmin, surveyorOnly, onNavigate, onSignOut }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  // A surveyor's whole world is the Surveys list (+ starting/continuing a
  // survey from it) — no Dashboard/Clients/Diary/Admin, since those expose
  // the full client book and financials this role isn't meant to see.
  const items = surveyorOnly
    ? [{ key: "surveyorHome", label: "Surveys", icon: ClipboardList, route: { view: "surveyorHome" } }]
    : [
        { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, route: { view: "dashboard" } },
        { key: "clients", label: "Clients", icon: Users, route: { view: "clients" } },
        { key: "enquiries", label: "Enquiries", icon: Inbox, route: { view: "enquiries" } },
        { key: "schedule", label: "Diary", icon: Calendar, route: { view: "schedule" } },
        { key: "reports", label: "Reports", icon: LayoutGrid },
        ...(isAdmin ? [{ key: "admin", label: "Admin", icon: UserCog, route: { view: "admin" } }] : []),
      ];
  // Sub-views with no sidebar entry of their own map back onto whichever
  // top-level item they were reached from, so that item still reads active.
  const clientSubViews = ["client", "newClient", "newJob", "job"];
  const surveyorSubViews = ["surveyorNew", "surveyorSurvey"];
  const isItemActive = (key) =>
    view === key ||
    (key === "clients" && clientSubViews.includes(view)) ||
    (key === "surveyorHome" && surveyorSubViews.includes(view));

  const navigate = (route) => {
    setMobileOpen(false);
    onNavigate(route);
  };

  const navList = (
    <div className="mt-2 flex-1 px-3 space-y-0.5">
      {items.map((it) => {
        const isActive = isItemActive(it.key);
        return (
          <div
            key={it.key}
            onClick={() => it.route && navigate(it.route)}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium ${it.route ? "cursor-pointer" : "cursor-default"}`}
            style={{
              background: isActive ? C.navyFaint : "transparent",
              color: isActive ? C.navy : C.inkMuted,
            }}
          >
            <it.icon size={16} />
            {it.label}
          </div>
        );
      })}
    </div>
  );

  const userFooter = (
    <div className="px-5 py-4 border-t flex items-center justify-between gap-2" style={{ borderColor: C.border }}>
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0" style={{ background: C.navyFaint, color: C.navy }}>
          {(userEmail || "?").slice(0, 2).toUpperCase()}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold truncate" style={{ color: C.ink }}>{userEmail}</div>
          <div className="text-[11px]" style={{ color: C.inkFaint }}>{surveyorOnly ? "Surveyor" : "Office staff"}</div>
        </div>
      </div>
      <button onClick={onSignOut} title="Sign out" className="shrink-0" style={{ color: C.inkFaint }}>
        <LogOut size={15} />
      </button>
    </div>
  );

  // The permanent rail makes sense for office staff — half a dozen nav
  // items, used on a desktop screen with room to spare. A surveyor has
  // exactly one ("Surveys"), and uses this on a phone or tablet where
  // every pixel of width matters for the room-tabs/photo UI — so that
  // role gets the compact top-bar-plus-drawer treatment unconditionally,
  // not just below the md breakpoint like everyone else.
  const compactNav = surveyorOnly;

  return (
    <>
      {/* Compact top bar — always for a surveyor, md:hidden (mobile/tablet-portrait) otherwise */}
      <div className={`${compactNav ? "flex" : "md:hidden flex"} w-full items-center justify-between px-4 py-3`} style={{ background: C.surface, borderBottom: `1px solid ${C.border}` }}>
        <img src={logo} alt="Loads4Less" className="h-7 w-auto" />
        <button onClick={() => setMobileOpen(true)} style={{ color: C.ink }} aria-label="Open menu">
          <Menu size={22} />
        </button>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div className="w-64 max-w-[80vw] flex flex-col" style={{ background: C.surface }}>
            <div className="px-5 py-6 flex items-center justify-between">
              <img src={logo} alt="Loads4Less" className="h-8 w-auto" />
              <button onClick={() => setMobileOpen(false)} style={{ color: C.inkFaint }} aria-label="Close menu">
                <X size={20} />
              </button>
            </div>
            {navList}
            {userFooter}
          </div>
          <div className="flex-1" style={{ background: "rgba(23,27,35,0.4)" }} onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Full rail — hidden entirely for a surveyor, md:flex (desktop/tablet-landscape) otherwise */}
      <div className={`${compactNav ? "hidden" : "hidden md:flex"} w-60 shrink-0 min-h-screen flex-col`} style={{ background: C.surface, borderRight: `1px solid ${C.border}` }}>
        <div className="px-5 py-6">
          <img src={logo} alt="Loads4Less" className="h-8 w-auto" />
          <div className="font-mono text-[9px] tracking-wider mt-2" style={{ color: C.inkFaint }}>OPS CONSOLE</div>
        </div>
        {navList}
        {userFooter}
      </div>
    </>
  );
}

function Breadcrumb({ crumbs, onNavigate }) {
  return (
    <div className="flex items-center gap-1.5 text-sm">
      {crumbs.map((c, i) => (
        <React.Fragment key={i}>
          {i > 0 && <ChevronRight size={13} style={{ color: C.inkFaint }} />}
          <span
            onClick={() => c.to && onNavigate(c.to)}
            className={c.to ? "cursor-pointer hover:underline" : ""}
            style={{ color: i === crumbs.length - 1 ? C.ink : C.inkMuted, fontWeight: i === crumbs.length - 1 ? 700 : 500 }}
          >
            {c.label}
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

/* Lets us jump to any lifecycle screen for a job regardless of its
   current stage — handy for reviewing the whole flow in a mockup,
   and mirrors how office staff may need to revisit earlier steps. */
function JobNav({ active, onSelect }) {
  const tabs = [
    { key: "survey", label: "Survey", icon: Ruler },
    { key: "quote", label: "Quote", icon: FileText },
    { key: "schedule", label: "Schedule", icon: Calendar },
    { key: "tracker", label: "Job tracking", icon: Route },
    { key: "invoice", label: "Invoice", icon: Receipt },
    { key: "comms", label: "Communications", icon: MessageSquare },
  ];
  return (
    <div className="flex items-center gap-1 p-1 rounded-xl w-fit" style={{ background: C.navyFaint }}>
      {tabs.map((t) => (
        <button
          key={t.key}
          onClick={() => onSelect(t.key)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-semibold transition-colors"
          style={{ background: active === t.key ? C.surface : "transparent", color: active === t.key ? C.navy : C.inkMuted, boxShadow: active === t.key ? "0 1px 2px rgba(0,0,0,0.06)" : "none" }}
        >
          <t.icon size={13} />
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Dashboard — the office's front page. Reads the same `clients`
   state the rest of the app already has loaded (no separate stats
   endpoint) plus its own leads fetch, same pattern as EnquiriesView.
---------------------------------------------------------------- */
function StatCard({ label, value, sub, icon: Icon, tone = "navy" }) {
  const tones = {
    navy: { bg: C.navyFaint, fg: C.navySoft },
    amber: { bg: C.amberSoft, fg: C.amber },
    teal: { bg: C.tealSoft, fg: C.teal },
    rust: { bg: C.rustSoft, fg: C.rust },
  };
  const t = tones[tone];
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>{label}</span>
        <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: t.bg }}>
          <Icon size={14} style={{ color: t.fg }} />
        </div>
      </div>
      <div className="font-display text-2xl font-bold" style={{ color: C.ink }}>{value}</div>
      {sub && <div className="text-[12px] mt-1" style={{ color: C.inkMuted }}>{sub}</div>}
    </Card>
  );
}

function daysSince(dateStr) {
  if (!dateStr) return null;
  const diffMs = Date.now() - new Date(dateStr).getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function DashboardView({ clients, idToken, onOpenJob, onNavigate, onApproveDraftReply }) {
  const [leads, setLeads] = useState([]);
  const [loadingLeads, setLoadingLeads] = useState(true);
  const [expandedLeadId, setExpandedLeadId] = useState(null);
  const [draftEdits, setDraftEdits] = useState({});
  const [sendingLeadId, setSendingLeadId] = useState(null);
  const [sentLeadIds, setSentLeadIds] = useState(new Set());
  const [aiError, setAiError] = useState("");

  useEffect(() => {
    api
      .listLeads(idToken)
      .then(setLeads)
      .catch(() => {})
      .finally(() => setLoadingLeads(false));
  }, [idToken]);

  // Each video-survey demo scenario is a fixed dataset, not a real queue —
  // one disappears the same way a real one would, by checking whether it's
  // already been acted on (a client matching that scenario exists) rather
  // than needing its own tracked state that would just be lost on
  // navigation. Others stay visible until they're actioned too.
  const pendingVideoDemos = AI_VIDEO_DEMOS.filter((demo) => !clients.some((c) => c.name === demo.clientName));

  const toggleLead = (lead) => {
    setAiError("");
    setExpandedLeadId((cur) => (cur === lead.id ? null : lead.id));
    setDraftEdits((d) => (d[lead.id] ? d : { ...d, [lead.id]: draftReplyForLead(lead) }));
  };

  const handleApproveDraft = async (lead) => {
    setSendingLeadId(lead.id);
    setAiError("");
    try {
      const draft = draftEdits[lead.id] || draftReplyForLead(lead);
      await onApproveDraftReply(lead, draft.subject.trim(), draft.body.trim());
      setSentLeadIds((s) => new Set([...s, lead.id]));
      setExpandedLeadId(null);
    } catch (err) {
      setAiError(err.message);
    } finally {
      setSendingLeadId(null);
    }
  };

  const allJobs = useMemo(
    () => clients.flatMap((c) => c.jobs.map((j) => ({ ...j, clientName: c.name, clientId: c.id }))),
    [clients]
  );
  const activeJobs = allJobs.filter((j) => j.stage < 6);

  const newLeads = useMemo(
    () => leads.filter((l) => l.status === "new" && !sentLeadIds.has(l.id)).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)),
    [leads, sentLeadIds]
  );

  // "Sent" isn't stale the moment it's sent — a couple of days is normal
  // turnaround for a customer to reply. Flag it once it's been long enough
  // that a nudge is actually useful, not just noise on day one.
  const STALE_QUOTE_DAYS = 3;
  const sentQuotes = useMemo(
    () =>
      activeJobs
        .filter((j) => j.quoteStatus === "sent")
        .map((j) => ({ ...j, daysWaiting: daysSince(j.updatedAt) }))
        .sort((a, b) => (b.daysWaiting || 0) - (a.daysWaiting || 0)),
    [activeJobs]
  );
  const staleQuotes = sentQuotes.filter((j) => (j.daysWaiting ?? 0) >= STALE_QUOTE_DAYS);

  const in7Days = (dateStr) => {
    const key = String(dateStr || "").slice(0, 10);
    if (!key) return false;
    const d = new Date(key);
    const diffDays = (d.getTime() - new Date(new Date().toDateString()).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays < 7;
  };
  const scheduledThisWeek = activeJobs.filter((j) => in7Days(j.date));

  const pipelineValue = activeJobs.reduce((sum, j) => sum + (Number(j.quoteTotal) || 0), 0);

  const stageCounts = [1, 2, 3, 4, 5].map((s) => ({
    stage: s,
    label: STAGES[s - 1],
    count: activeJobs.filter((j) => j.stage === s).length,
  }));

  const sortedAttentionItems = [
    ...newLeads.map((l) => ({
      kind: "lead",
      key: `lead-${l.id}`,
      lead: l,
      title: [l.first_name, l.surname].filter(Boolean).join(" ") || l.email || "New enquiry",
      detail: l.service_type ? `AI has drafted a reply — ${l.service_type}` : "AI has drafted a reply",
      when: daysSince(l.created_at),
    })),
    ...staleQuotes.map((j) => ({
      kind: "quote",
      key: `quote-${j.id}`,
      title: `${j.clientName} — ${j.title}`,
      detail: `Quote sent, no reply yet — £${(Number(j.quoteTotal) || 0).toFixed(2)}`,
      when: j.daysWaiting,
      onClick: () => onOpenJob(j.clientId, j),
    })),
  ].sort((a, b) => (b.when || 0) - (a.when || 0));

  // Pinned first rather than sorted by "when" — these are the flagship
  // items for this walkthrough, not a queue-age comparison against the
  // others.
  const attentionItems = [
    ...pendingVideoDemos.map((demo) => ({
      kind: "aiVideo",
      key: `ai-video-review-${demo.id}`,
      title: `${demo.clientName} — video survey reviewed by AI`,
      detail: `${demo.rooms.length} rooms captured, a full itemised draft quote out — ready for your review`,
      when: null,
      onClick: () => onNavigate({ view: "aiVideoReview", demoId: demo.id }),
    })),
    ...sortedAttentionItems,
  ];

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Dashboard</h1>
        <p className="text-sm mt-1" style={{ color: C.inkMuted }}>What's moving, and what needs you today.</p>
      </div>

      <div className="grid grid-cols-4 gap-4 mb-6">
        <StatCard
          label="ACTIVE JOBS"
          value={activeJobs.length}
          sub={`${stageCounts.map((s) => `${s.count} ${s.label.toLowerCase()}`).filter((_, i) => stageCounts[i].count > 0).join(" · ") || "none in flight"}`}
          icon={Route}
          tone="navy"
        />
        <StatCard
          label="NEW ENQUIRIES"
          value={loadingLeads ? "…" : newLeads.length}
          sub={newLeads.length ? "Waiting on a first response" : "All caught up"}
          icon={Inbox}
          tone={newLeads.length ? "amber" : "teal"}
        />
        <StatCard
          label="QUOTES AWAITING REPLY"
          value={sentQuotes.length}
          sub={staleQuotes.length ? `${staleQuotes.length} over ${STALE_QUOTE_DAYS} days — worth a nudge` : "All recently sent"}
          icon={FileText}
          tone={staleQuotes.length ? "rust" : "navy"}
        />
        <StatCard
          label="SCHEDULED THIS WEEK"
          value={scheduledThisWeek.length}
          sub="Next 7 days"
          icon={Calendar}
          tone="teal"
        />
      </div>

      <div className="grid grid-cols-[1.6fr_1fr] gap-6">
        <Card className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>
              NEEDS ATTENTION {attentionItems.length > 0 && `(${attentionItems.length})`}
            </div>
          </div>
          {attentionItems.length === 0 ? (
            <p className="text-sm" style={{ color: C.inkMuted }}>Nothing urgent right now — new enquiries and unanswered quotes will show up here.</p>
          ) : (
            <div className="space-y-1">
              {attentionItems.map((item) => {
                const isLead = item.kind === "lead";
                const isExpanded = isLead && expandedLeadId === item.lead.id;
                const draft = isLead ? draftEdits[item.lead.id] || draftReplyForLead(item.lead) : null;
                return (
                  <div key={item.key}>
                    <div
                      onClick={isLead ? () => toggleLead(item.lead) : item.onClick}
                      className="flex items-center justify-between py-2.5 px-2 -mx-2 rounded-lg cursor-pointer"
                      style={{ borderBottom: isExpanded ? "none" : `1px solid ${C.border}` }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                          style={{ background: item.kind === "quote" ? C.rustSoft : item.kind === "aiVideo" ? C.tealSoft : C.amberSoft }}
                        >
                          {item.kind === "quote" ? (
                            <FileText size={13} style={{ color: C.rust }} />
                          ) : item.kind === "aiVideo" ? (
                            <PlayCircle size={13} style={{ color: C.teal }} />
                          ) : (
                            <Inbox size={13} style={{ color: C.amber }} />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold truncate" style={{ color: C.ink }}>{item.title}</div>
                          <div className="text-[12px] truncate" style={{ color: C.inkMuted }}>{item.detail}</div>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono shrink-0 ml-3 flex items-center gap-2">
                        {(isLead || item.kind === "aiVideo") && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold" style={{ background: C.tealSoft, color: C.teal }}>
                            <Sparkles size={10} /> AI
                          </span>
                        )}
                        <span style={{ color: C.inkFaint }}>{item.when ? `${item.when}d ago` : item.kind === "aiVideo" ? "new" : "today"}</span>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mb-3 mt-1 p-3 rounded-lg" style={{ background: C.tealSoft, border: `1px solid ${C.border}` }}>
                        <div className="flex items-center gap-1.5 mb-2.5 text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.teal }}>
                          <Wand2 size={12} /> AI-DRAFTED REPLY — REVIEW BEFORE SENDING
                        </div>
                        <Field
                          label="Subject"
                          value={draft.subject}
                          onChange={(e) => setDraftEdits((d) => ({ ...d, [item.lead.id]: { ...draft, subject: e.target.value } }))}
                        />
                        <label className="block text-[11px] font-mono font-semibold tracking-wide mt-2.5 mb-1.5" style={{ color: C.inkFaint }}>MESSAGE</label>
                        <textarea
                          value={draft.body}
                          onChange={(e) => setDraftEdits((d) => ({ ...d, [item.lead.id]: { ...draft, body: e.target.value } }))}
                          rows={7}
                          className="w-full text-sm rounded-lg px-3 py-2 outline-none"
                          style={{ background: C.surface, border: `1px solid ${C.border}`, color: C.ink }}
                        />
                        {aiError && <p className="text-[12px] mt-2" style={{ color: C.rust }}>{aiError}</p>}
                        <div className="flex items-center gap-2 mt-3">
                          <Button
                            variant="amber"
                            icon={Mail}
                            onClick={() => handleApproveDraft(item.lead)}
                            disabled={sendingLeadId === item.lead.id || !draft.subject.trim() || !draft.body.trim()}
                          >
                            {sendingLeadId === item.lead.id ? "Sending…" : "Approve & send"}
                          </Button>
                          <Button variant="ghost" onClick={() => setExpandedLeadId(null)}>Cancel</Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card className="p-4" style={{ background: C.navy, border: "none" }}>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: "#8FA0C6" }}>ACTIVE PIPELINE VALUE</div>
            <div className="font-display text-2xl font-bold text-white">£{pipelineValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div className="text-[12px] mt-1" style={{ color: "#8FA0C6" }}>Across {activeJobs.length} active jobs</div>
          </Card>

          <Card className="p-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>QUICK LINKS</div>
            <div className="space-y-2">
              <button onClick={() => onNavigate({ view: "enquiries" })} className="w-full flex items-center gap-2 text-[13px] font-semibold" style={{ color: C.navySoft }}>
                <Inbox size={14} /> Review enquiries
              </button>
              <button onClick={() => onNavigate({ view: "schedule" })} className="w-full flex items-center gap-2 text-[13px] font-semibold" style={{ color: C.navySoft }}>
                <Calendar size={14} /> Open the diary
              </button>
              <button onClick={() => onNavigate({ view: "clients" })} className="w-full flex items-center gap-2 text-[13px] font-semibold" style={{ color: C.navySoft }}>
                <Users size={14} /> All clients
              </button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: AI video survey review (dashboard demo)
---------------------------------------------------------------- */
// Handles both the illustrative demos (no photos — a gradient placeholder
// stands in for a video still) and the real-photo demo (an actual set of
// room photos to flick through). Its own component, not inline in the
// .map() below, because it needs its own photoIndex — one shared piece of
// state on the parent would make every room's carousel move in lockstep.
function RoomMediaPanel({ room }) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const photos = room.photos || [];

  if (!photos.length) {
    const toneBg = { navy: C.navyFaint, amber: C.amberSoft, teal: C.tealSoft }[room.tone] || C.navyFaint;
    const toneFg = { navy: C.navySoft, amber: C.amber, teal: C.teal }[room.tone] || C.navySoft;
    return (
      <div className="h-40 flex items-center justify-center relative" style={{ background: `linear-gradient(135deg, ${toneBg}, ${C.surface})` }}>
        <Camera size={28} style={{ color: toneFg, opacity: 0.5 }} />
        {room.timestamp && (
          <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold" style={{ background: "rgba(23,27,35,0.75)", color: "#fff" }}>
            {room.timestamp}
          </span>
        )}
        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold" style={{ background: toneBg, color: toneFg }}>
          VIDEO STILL
        </span>
      </div>
    );
  }

  const goPhoto = (delta, e) => {
    e.stopPropagation();
    setPhotoIndex((i) => (i + delta + photos.length) % photos.length);
  };

  return (
    <div className="h-40 relative" style={{ background: "#000" }}>
      <img src={photos[photoIndex]} alt={`${room.label} — photo ${photoIndex + 1} of ${photos.length}`} className="w-full h-full object-cover" />
      {photos.length > 1 && (
        <>
          <button
            onClick={(e) => goPhoto(-1, e)}
            className="absolute left-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center"
            style={{ background: "rgba(23,27,35,0.65)", color: "#fff" }}
            title="Previous photo"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            onClick={(e) => goPhoto(1, e)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center"
            style={{ background: "rgba(23,27,35,0.65)", color: "#fff" }}
            title="Next photo"
          >
            <ChevronRight size={14} />
          </button>
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1">
            {photos.map((_, i) => (
              <span key={i} className="w-1.5 h-1.5 rounded-full" style={{ background: i === photoIndex ? "#fff" : "rgba(255,255,255,0.45)" }} />
            ))}
          </div>
        </>
      )}
      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold" style={{ background: "rgba(23,27,35,0.75)", color: "#fff" }}>
        {photoIndex + 1} / {photos.length}
      </span>
    </div>
  );
}

function AiVideoReviewView({ demo, onBack, onApprove }) {
  // Flagged items (fixtures, live animals) start unticked — the model
  // flagging something is it saying "a person should decide this one", not
  // volunteering it for the quote by default.
  const initialSelected = useMemo(() => {
    const sel = {};
    demo.rooms.forEach((room) => {
      room.items.forEach((item, idx) => { sel[`${room.key}-${idx}`] = !item.flagged; });
    });
    return sel;
  }, [demo]);
  const [selected, setSelected] = useState(initialSelected);
  const [approving, setApproving] = useState(false);

  const toggleItem = (room, idx) => {
    const key = `${room.key}-${idx}`;
    setSelected((s) => ({ ...s, [key]: !s[key] }));
  };

  const selectedItems = demo.rooms.flatMap((room) =>
    room.items
      .map((item, idx) => ({ room: room.label, name: item.name, cuft: item.cuft, qty: item.qty, packing: item.packing, key: `${room.key}-${idx}` }))
      .filter((i) => selected[i.key])
  );
  const totalCuft = selectedItems.reduce((sum, i) => sum + i.cuft * i.qty, 0);
  const rate = 1.35;
  const estimate = totalCuft * rate;

  // onApprove reports failure via the app's shared apiError banner rather
  // than throwing — it stays on this screen either way, so unconditionally
  // clearing "approving" afterwards (not a try/catch) is what actually
  // un-stalls the button on a failed create.
  const handleApprove = async () => {
    setApproving(true);
    await onApprove(demo, selectedItems);
    setApproving(false);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <button onClick={onBack} className="flex items-center gap-1 text-[12px] font-semibold mb-2" style={{ color: C.navySoft }}>
            <ChevronLeft size={14} /> Back to dashboard
          </button>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>AI video survey review</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {demo.clientName} — {demo.rooms.length} rooms captured, itemised by AI. Untick anything that shouldn't be on the quote, then approve.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold shrink-0" style={{ background: C.tealSoft, color: C.teal }}>
          <Sparkles size={12} /> AGENT CORE · BEDROCK
        </span>
      </div>

      <Card className="p-4 mb-5">
        <div className="grid grid-cols-4 gap-4 text-[13px]">
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>CLIENT</div>
            <div style={{ color: C.ink }} className="font-semibold">{demo.clientName}</div>
            <div style={{ color: C.inkMuted }}>{demo.email}</div>
          </div>
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>FROM</div>
            <div style={{ color: C.ink }}>{demo.fromAddress}</div>
          </div>
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>TO</div>
            <div style={{ color: C.ink }}>{demo.toAddress}</div>
          </div>
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>PHONE</div>
            <div style={{ color: C.ink }}>{demo.contactPhone}</div>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 mb-5" style={{ gridTemplateColumns: `repeat(${demo.rooms.length}, minmax(0, 1fr))` }}>
        {demo.rooms.map((room) => (
          <Card key={room.key} className="overflow-hidden">
            <RoomMediaPanel room={room} />
            <div className="p-3">
              <div className="text-[13px] font-semibold mb-2" style={{ color: C.ink }}>{room.label}</div>
              <div className="space-y-1.5">
                {room.items.map((item, idx) => {
                  const key = `${room.key}-${idx}`;
                  const checked = !!selected[key];
                  const packing = PACKING_BY_VALUE[item.packing] || PACKING_BY_VALUE.none;
                  return (
                    <label key={key} className="flex items-center justify-between gap-2 py-1 cursor-pointer" title={item.flagNote || packing.label}>
                      <span className="flex items-center gap-1.5 text-[12.5px] min-w-0" style={{ color: checked ? C.ink : C.inkFaint }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleItem(room, idx)} className="w-3.5 h-3.5 shrink-0" />
                        {item.packing !== "none" && (
                          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: packing.fg }} />
                        )}
                        <span className="truncate">{item.name}{item.qty > 1 ? ` ×${item.qty}` : ""}</span>
                        {item.flagged && (
                          <span className="shrink-0 px-1 py-0.5 rounded text-[9px] font-mono font-semibold" style={{ background: C.amberSoft, color: C.amber }}>
                            CONFIRM
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-mono shrink-0" style={{ color: C.inkFaint }}>{(item.cuft * item.qty).toLocaleString()} ft³</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-[1.6fr_1fr] gap-6">
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>AI SUMMARY</div>
          <p className="text-[13px]" style={{ color: C.inkMuted }}>
            {selectedItems.length} items confirmed across {demo.rooms.length} rooms — {totalCuft.toLocaleString()} cu ft total.
            Approving creates a new client and job from this survey, logs the detected inventory against it, and lands you on
            the real Quote screen to adjust and send.
          </p>
        </Card>
        <div className="space-y-3">
          <Card className="p-4" style={{ background: C.navy, border: "none" }}>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: "#8FA0C6" }}>INDICATIVE VOLUME</div>
            <div className="font-display text-2xl font-bold text-white">{totalCuft.toLocaleString()} cu ft</div>
            <div className="text-[12px] mt-1" style={{ color: "#8FA0C6" }}>≈ £{estimate.toFixed(2)} before modifiers</div>
          </Card>
          <Button
            variant="amber"
            icon={Wand2}
            className="w-full justify-center"
            onClick={handleApprove}
            disabled={approving || selectedItems.length === 0}
          >
            {approving ? "Creating job…" : "Approve draft & create job"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Client list
---------------------------------------------------------------- */
function ClientListView({ clients, loading, onOpenClient, onNewClient }) {
  const [query, setQuery] = useState("");
  const filtered = clients.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Clients</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {loading ? "Loading…" : `${clients.length} clients · ${clients.reduce((a, c) => a + c.jobs.length, 0)} active jobs on file`}
          </p>
        </div>
        <Button variant="amber" icon={Plus} onClick={onNewClient}>New client</Button>
      </div>

      <div className="flex items-center gap-3 mb-4">
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg flex-1 max-w-sm" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
          <Search size={15} style={{ color: C.inkFaint }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients…"
            className="text-sm outline-none w-full bg-transparent"
            style={{ color: C.ink }}
          />
        </div>
        <Button variant="ghost" icon={LayoutGrid}>Filter by stage</Button>
      </div>

      <Card>
        <div className="grid grid-cols-[2fr_1fr_1.2fr_2.4fr_auto] gap-4 px-5 py-3 text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint, borderBottom: `1px solid ${C.border}` }}>
          <div>CLIENT</div>
          <div>TYPE</div>
          <div>PRIMARY CONTACT</div>
          <div>JOBS &amp; STAGES</div>
          <div></div>
        </div>
        {filtered.map((c) => (
          <div
            key={c.id}
            onClick={() => onOpenClient(c.id)}
            className="grid grid-cols-[2fr_1fr_1.2fr_2.4fr_auto] gap-4 px-5 py-4 items-center cursor-pointer hover:bg-[#FAFBFC] transition-colors"
            style={{ borderBottom: `1px solid ${C.border}` }}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: C.navyFaint }}>
                {c.type === "Organisation" ? <Building2 size={15} style={{ color: C.navySoft }} /> : <User size={15} style={{ color: C.navySoft }} />}
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: C.ink }}>{c.name}</div>
                <div className="text-[12px]" style={{ color: C.inkFaint }}>{c.jobs.length} job{c.jobs.length !== 1 ? "s" : ""} on file</div>
              </div>
            </div>
            <div className="text-[13px]" style={{ color: C.inkMuted }}>{c.type}</div>
            <div className="text-[13px]" style={{ color: C.inkMuted }}>{c.contact}</div>
            <div className="flex flex-wrap gap-1.5">
              {c.jobs.length > 0 ? (
                c.jobs.map((j) => <StageBadge key={j.id} stage={j.stage} size="sm" />)
              ) : (
                <span className="text-[12px]" style={{ color: C.inkFaint }}>No jobs yet</span>
              )}
            </div>
            <ChevronRight size={16} style={{ color: C.inkFaint }} />
          </div>
        ))}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: New client form
---------------------------------------------------------------- */
function NewClientView({ onCancel, onCreate }) {
  const [form, setForm] = useState({ type: "Organisation", name: "", contact: "", phone: "", email: "", billingAddress: "", notes: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const canSave = form.name.trim() && form.contact.trim() && (form.phone.trim() || form.email.trim());

  return (
    <div>
      <button onClick={onCancel} className="flex items-center gap-1.5 text-sm font-medium mb-4" style={{ color: C.inkMuted }}>
        <ArrowLeft size={15} /> All clients
      </button>
      <h1 className="font-display text-2xl font-bold mb-1" style={{ color: C.ink }}>New client</h1>
      <p className="text-sm mb-6" style={{ color: C.inkMuted }}>
        Add a client before creating their first job. Organisations like councils can hold multiple jobs under one record.
      </p>

      <div className="grid grid-cols-[1.6fr_1fr] gap-6">
        <Card className="p-5">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>CLIENT TYPE</div>
          <div className="flex gap-2 mb-5">
            {["Organisation", "Individual"].map((t) => (
              <button
                key={t}
                onClick={() => setForm((f) => ({ ...f, type: t }))}
                className="flex-1 flex items-center justify-center gap-2 py-3 rounded-lg text-sm font-semibold transition-colors"
                style={{ background: form.type === t ? C.navy : C.navyFaint, color: form.type === t ? "#fff" : C.navySoft }}
              >
                {t === "Organisation" ? <Building2 size={15} /> : <User size={15} />} {t}
              </button>
            ))}
          </div>

          <div className="space-y-4">
            <Field
              label={form.type === "Organisation" ? "ORGANISATION NAME" : "FULL NAME"}
              value={form.name}
              onChange={set("name")}
              placeholder={form.type === "Organisation" ? "e.g. Manchester City Council" : "e.g. Sarah Whitfield"}
            />
            <Field label="PRIMARY CONTACT" value={form.contact} onChange={set("contact")} placeholder="Name and role, e.g. Priya Nair — Facilities" />
            <div className="grid grid-cols-2 gap-4">
              <Field label="PHONE" value={form.phone} onChange={set("phone")} placeholder="07700 900321" icon={Phone} />
              <Field label="EMAIL" value={form.email} onChange={set("email")} placeholder="name@example.com" icon={Mail} />
            </div>
            <Field label="BILLING ADDRESS" value={form.billingAddress} onChange={set("billingAddress")} placeholder="Street, town, postcode" />
            <div>
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>NOTES</div>
              <textarea
                rows={3}
                value={form.notes}
                onChange={set("notes")}
                placeholder="Anything the team should know…"
                className="w-full text-[13px] rounded-lg p-2.5 outline-none resize-none"
                style={{ border: `1px solid ${C.border}`, color: C.ink }}
              />
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>WHAT HAPPENS NEXT</div>
            <ul className="space-y-2 text-[13px] list-disc pl-4" style={{ color: C.inkMuted }}>
              <li>Client record is created with no jobs yet</li>
              <li>Add their first job to start the lifecycle: survey → quote → schedule → job → invoice</li>
              <li>Every future job for this client lives under this one record</li>
            </ul>
          </Card>
          <Button variant="amber" className="w-full justify-center" disabled={!canSave} onClick={() => canSave && onCreate(form)}>
            Create client
          </Button>
          <Button variant="ghost" className="w-full justify-center" onClick={onCancel}>Cancel</Button>
          {!canSave && (
            <div className="text-[11px]" style={{ color: C.inkFaint }}>
              Name, contact, and at least one of phone/email are required.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: New job form
---------------------------------------------------------------- */
function NewJobView({ client, onCancel, onCreate }) {
  const [form, setForm] = useState({ title: "", from: "", to: "", date: "", window: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const canSave = form.title.trim() && form.from.trim() && form.to.trim();

  return (
    <div>
      <button onClick={onCancel} className="flex items-center gap-1.5 text-sm font-medium mb-4" style={{ color: C.inkMuted }}>
        <ArrowLeft size={15} /> {client.name}
      </button>
      <h1 className="font-display text-2xl font-bold mb-1" style={{ color: C.ink }}>New job</h1>
      <p className="text-sm mb-6" style={{ color: C.inkMuted }}>
        Starts at the Survey stage — a cubic-ft quote follows once the inventory is captured.
      </p>

      <div className="grid grid-cols-[1.6fr_1fr] gap-6">
        <Card className="p-5">
          <div className="space-y-4">
            <Field label="JOB TITLE" value={form.title} onChange={set("title")} placeholder="e.g. 3-bed house move" />
            <div className="grid grid-cols-2 gap-4">
              <Field label="FROM ADDRESS" value={form.from} onChange={set("from")} placeholder="Pickup address" icon={MapPin} />
              <Field label="TO ADDRESS" value={form.to} onChange={set("to")} placeholder="Delivery address" icon={MapPin} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="DATE" type="date" value={form.date} onChange={set("date")} icon={Calendar} />
              <Field label="ARRIVAL WINDOW" value={form.window} onChange={set("window")} placeholder="e.g. 08:00 – 13:00" icon={Clock} />
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Button variant="amber" className="w-full justify-center" disabled={!canSave} onClick={() => canSave && onCreate(form)}>
            Create job
          </Button>
          <Button variant="ghost" className="w-full justify-center" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}

const INTERACTION_TYPES_CONFIG = {
  email: { label: "Email", icon: Mail },
  sms: { label: "SMS", icon: MessageSquare },
  call: { label: "Call", icon: Phone },
  note: { label: "Note", icon: FileText },
};

// datetime-local wants "YYYY-MM-DDTHH:mm" in local time, no timezone
// suffix — new Date().toISOString() gives UTC with a "Z", so this trims
// and offsets rather than just slicing the ISO string.
function nowForDatetimeLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

// Walks each interaction's parent_id chain to work out two things the API
// doesn't hand over pre-computed: which conversation it belongs to (the
// id at the top of its chain, used to group and to order conversations by
// whichever was active most recently) and how deep it sits in that
// conversation (how many hops back to that root — a direct reply is 1, a
// reply to a reply is 2, and so on). depth is what turns this into an
// actual staircase in the UI rather than one flat pile per conversation.
function groupIntoThreads(interactions) {
  const byId = new Map(interactions.map((i) => [i.id, i]));

  const chainInfo = (start) => {
    let depth = 0;
    let current = start;
    const seen = new Set();
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent_id);
      depth += 1;
    }
    return { rootId: current.id, depth };
  };

  const groups = new Map();
  for (const i of interactions) {
    const { rootId, depth } = chainInfo(i);
    if (!groups.has(rootId)) groups.set(rootId, []);
    groups.get(rootId).push({ ...i, depth });
  }
  const threads = Array.from(groups.values());
  for (const items of threads) {
    items.sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at));
  }
  threads.sort((a, b) => {
    const latest = (items) => Math.max(...items.map((i) => new Date(i.occurred_at).getTime()));
    return latest(b) - latest(a);
  });
  return threads;
}

const THREAD_INDENT_PX = 28;
const THREAD_MAX_DEPTH = 6; // caps how far a very long back-and-forth can march boxes to the right

function InteractionCard({ i, onReply, jobLabel }) {
  const cfg = INTERACTION_TYPES_CONFIG[i.type] || INTERACTION_TYPES_CONFIG.note;
  const Icon = cfg.icon;
  const DirIcon = i.direction === "inbound" ? ArrowDownLeft : ArrowUpRight;
  const canReply = onReply && i.type === "email" && i.direction === "inbound";
  return (
    <Card className="p-3.5">
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: C.navyFaint }}>
          <Icon size={14} style={{ color: C.navySoft }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[13px] font-semibold" style={{ color: C.ink }}>{cfg.label}</span>
            <span className="flex items-center gap-0.5 text-[11px]" style={{ color: C.inkFaint }}>
              <DirIcon size={11} />
              {i.direction === "inbound" ? "Inbound" : "Outbound"}
            </span>
            {i.outcome && (
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded" style={{ background: C.surfaceSunk, color: C.inkMuted }}>{i.outcome}</span>
            )}
            {jobLabel && (
              <span className="text-[11px] font-mono px-1.5 py-0.5 rounded" style={{ background: C.navyFaint, color: C.navySoft }}>{jobLabel}</span>
            )}
            <span className="text-[11px] ml-auto" style={{ color: C.inkFaint }}>
              {new Date(i.occurred_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </span>
          </div>
          {i.subject && <div className="text-[13px] font-medium mt-1" style={{ color: C.ink }}>{i.subject}</div>}
          {i.notes && <div className="text-[13px] mt-0.5 whitespace-pre-wrap" style={{ color: C.inkMuted }}>{i.notes}</div>}
          <div className="flex items-center justify-between mt-1.5">
            <div className="text-[11px]" style={{ color: C.inkFaint }}>Logged by {i.created_by}</div>
            {canReply && (
              <button onClick={() => onReply(i)} className="text-[11px] font-semibold" style={{ color: C.navySoft }}>Reply</button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

// jobId (optional): scopes this instance to one job — used inside JobShell,
// where every interaction logged here is implicitly about that job, no
// picker needed. Omitted at the client level, where a client's history
// spans every job (and things that aren't about any particular job at
// all), so `jobs` is offered instead as an optional "relates to job" tag —
// exactly the context an AI reading this later would need to know which
// move an email or call was actually about, per the reason this exists.
function ClientInteractions({ clientId, clientEmail, idToken, currentUserEmail, jobId, jobs }) {
  const [interactions, setInteractions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [logging, setLogging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    type: "call",
    direction: "outbound",
    subject: "",
    notes: "",
    outcome: "",
    occurredAt: nowForDatetimeLocal(),
    jobId: jobId || "",
  });
  const [composing, setComposing] = useState(false);
  const [sending, setSending] = useState(false);
  const [compose, setCompose] = useState({ subject: "", body: "", jobId: jobId || "" });
  const [replyingTo, setReplyingTo] = useState(null);

  const jobsById = useMemo(() => Object.fromEntries((jobs || []).map((j) => [j.id, j])), [jobs]);
  // A reply captured automatically off a real email doesn't always carry
  // its own job tag (data-api backfills it from the parent going forward,
  // but that can't rewrite anything captured before that existed) — so
  // this walks each interaction's own parent chain rather than trusting
  // job_id alone, and includes it if *anything* in that chain, including
  // itself, is tagged to this job. A reply-to-a-reply still shows even if
  // only the original root carries the tag.
  const visibleInteractions = useMemo(() => {
    if (!jobId) return interactions;
    const byId = new Map(interactions.map((i) => [i.id, i]));
    const belongsToJob = (i) => {
      let current = i;
      const seen = new Set();
      while (current) {
        if (current.job_id === jobId) return true;
        if (!current.parent_id || seen.has(current.id) || !byId.has(current.parent_id)) return false;
        seen.add(current.id);
        current = byId.get(current.parent_id);
      }
      return false;
    };
    return interactions.filter(belongsToJob);
  }, [interactions, jobId]);

  const startReply = (i) => {
    setReplyingTo(i);
    setCompose({ subject: /^re:/i.test(i.subject || "") ? i.subject : `Re: ${i.subject || ""}`, body: "", jobId: jobId || i.job_id || "" });
    setComposing(true);
  };

  const load = () => {
    setLoading(true);
    setError("");
    api
      .listInteractions(idToken, clientId)
      .then(setInteractions)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const created = await api.addInteraction(idToken, clientId, {
        type: form.type,
        direction: form.direction,
        subject: form.subject.trim() || null,
        notes: form.notes.trim() || null,
        outcome: form.outcome.trim() || null,
        occurredAt: new Date(form.occurredAt).toISOString(),
        createdBy: currentUserEmail,
        jobId: jobId || form.jobId || null,
      });
      setInteractions((list) => [created, ...list]);
      setForm({ type: "call", direction: "outbound", subject: "", notes: "", outcome: "", occurredAt: nowForDatetimeLocal(), jobId: jobId || "" });
      setLogging(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Sending is two calls, same pattern as the portal invite flow: the
  // email actually going out (notify-api, which has no DB access) and it
  // showing up in this list (data-api) are separate concerns. If the send
  // fails, nothing gets logged — there'd be nothing true to log yet.
  const handleSend = async (e) => {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      const inReplyTo = replyingTo?.message_id || undefined;
      const sent = await api.sendClientEmail(idToken, clientId, {
        to: clientEmail,
        subject: compose.subject.trim(),
        body: compose.body.trim(),
        inReplyTo,
      });
      const created = await api.addInteraction(idToken, clientId, {
        type: "email",
        direction: "outbound",
        subject: compose.subject.trim(),
        notes: compose.body.trim(),
        createdBy: currentUserEmail,
        messageId: sent.messageId,
        inReplyTo,
        jobId: jobId || compose.jobId || null,
      });
      setInteractions((list) => [created, ...list]);
      setCompose({ subject: "", body: "", jobId: jobId || "" });
      setComposing(false);
      setReplyingTo(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-display text-lg font-bold" style={{ color: C.ink }}>
          {jobId ? "Communications" : "Communication history"} <span className="font-mono text-sm font-normal" style={{ color: C.inkFaint }}>({visibleInteractions.length})</span>
        </h2>
        {!logging && !composing && (
          <div className="flex gap-2">
            {clientEmail && (
              <Button variant="amber" icon={Mail} onClick={() => { setReplyingTo(null); setCompose({ subject: "", body: "", jobId: jobId || "" }); setComposing(true); }}>Send email</Button>
            )}
            <Button variant="ghost" icon={Plus} onClick={() => setLogging(true)}>Log interaction</Button>
          </div>
        )}
      </div>
      <p className="text-[13px] mb-4" style={{ color: C.inkMuted }}>
        {jobId
          ? "Email, calls, and notes about this job specifically."
          : "Every email, text, and phone call with this client, in one place — calls have to be logged manually since there's no telephony integration yet."}
      </p>

      {error && (
        <div className="mb-4 px-3 py-2.5 rounded-lg text-[13px] flex items-center gap-2" style={{ background: C.rustSoft, color: C.rust }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      {composing && (
        <Card className="p-4 mb-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>
            {replyingTo ? `REPLYING TO ${clientEmail}'S EMAIL` : `TO ${clientEmail}`}
          </div>
          <form onSubmit={handleSend}>
            {!jobId && jobs && jobs.length > 0 && (
              <div className="mb-3">
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>RELATES TO JOB</div>
                <select
                  value={compose.jobId}
                  onChange={(e) => setCompose((c) => ({ ...c, jobId: e.target.value }))}
                  className="text-sm rounded-lg px-3 py-2 outline-none w-full"
                  style={{ border: `1px solid ${C.border}`, color: C.ink }}
                >
                  <option value="">General (not job-specific)</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.id} — {j.title}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="mb-3">
              <Field label="SUBJECT" value={compose.subject} onChange={(e) => setCompose((c) => ({ ...c, subject: e.target.value }))} placeholder="e.g. Your quote for the move" />
            </div>
            <div className="mb-3">
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>MESSAGE</div>
              <textarea
                rows={6}
                value={compose.body}
                onChange={(e) => setCompose((c) => ({ ...c, body: e.target.value }))}
                placeholder="Write your message…"
                className="w-full text-[13px] rounded-lg p-2.5 outline-none resize-none"
                style={{ border: `1px solid ${C.border}`, color: C.ink }}
              />
            </div>
            <div className="flex gap-2">
              <Button variant="amber" disabled={sending || !compose.subject.trim() || !compose.body.trim()}>{sending ? "Sending…" : replyingTo ? "Send reply" : "Send"}</Button>
              <Button variant="ghost" type="button" onClick={() => { setComposing(false); setReplyingTo(null); }}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      {logging && (
        <Card className="p-4 mb-4">
          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-3 gap-3 mb-3">
              <div>
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>TYPE</div>
                <select value={form.type} onChange={set("type")} className="text-sm rounded-lg px-3 py-2 outline-none w-full capitalize" style={{ border: `1px solid ${C.border}`, color: C.ink }}>
                  {Object.entries(INTERACTION_TYPES_CONFIG).map(([key, cfg]) => (
                    <option key={key} value={key}>{cfg.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>DIRECTION</div>
                <select value={form.direction} onChange={set("direction")} className="text-sm rounded-lg px-3 py-2 outline-none w-full" style={{ border: `1px solid ${C.border}`, color: C.ink }}>
                  <option value="outbound">Outbound (we contacted them)</option>
                  <option value="inbound">Inbound (they contacted us)</option>
                </select>
              </div>
              <div>
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>WHEN</div>
                <input
                  type="datetime-local"
                  value={form.occurredAt}
                  onChange={set("occurredAt")}
                  className="text-sm rounded-lg px-3 py-2 outline-none w-full"
                  style={{ border: `1px solid ${C.border}`, color: C.ink }}
                />
              </div>
            </div>
            {!jobId && jobs && jobs.length > 0 && (
              <div className="mb-3">
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>RELATES TO JOB</div>
                <select value={form.jobId} onChange={set("jobId")} className="text-sm rounded-lg px-3 py-2 outline-none w-full" style={{ border: `1px solid ${C.border}`, color: C.ink }}>
                  <option value="">General (not job-specific)</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.id} — {j.title}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="mb-3">
              <Field label="SUBJECT" value={form.subject} onChange={set("subject")} placeholder="e.g. Confirmed moving date" />
            </div>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>NOTES</div>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={set("notes")}
                  placeholder="What was said/sent…"
                  className="w-full text-[13px] rounded-lg p-2.5 outline-none resize-none"
                  style={{ border: `1px solid ${C.border}`, color: C.ink }}
                />
              </div>
              <div>
                <Field label="OUTCOME (OPTIONAL)" value={form.outcome} onChange={set("outcome")} placeholder="e.g. Answered, No answer, Replied…" />
              </div>
            </div>
            <div className="flex gap-2">
              <Button variant="amber" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
              <Button variant="ghost" type="button" onClick={() => setLogging(false)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <div className="text-[13px]" style={{ color: C.inkFaint }}>Loading…</div>
      ) : visibleInteractions.length === 0 ? (
        <Card className="p-6 text-center">
          <p className="text-sm" style={{ color: C.inkFaint }}>
            {jobId ? "No communications logged for this job yet." : "No interactions logged yet."}
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {groupIntoThreads(visibleInteractions).map((thread) => (
            // Each message is its own self-contained box — indent alone
            // (no border, no "thread" wrapper) is what shows a reply
            // falls under the message above it, staircasing further right
            // with every additional reply-to-a-reply. A new, unrelated
            // conversation starts back at the left edge.
            <div key={thread[0].id} className="space-y-2">
              {thread.map((i) => (
                <div key={i.id} style={{ marginLeft: Math.min(i.depth, THREAD_MAX_DEPTH) * THREAD_INDENT_PX }}>
                  <InteractionCard i={i} onReply={clientEmail ? startReply : undefined} jobLabel={!jobId ? jobsById[i.job_id]?.id : null} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Client detail (Client 360)
---------------------------------------------------------------- */
function ClientDetailView({ client, onBack, onOpenJob, onNewJob, onDeleteClient, idToken, currentUserEmail }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // onDeleteClient navigates away (back to the client list) on success, so
  // this component unmounts before setDeleting(false) would matter; it
  // only fires on failure, where the shared apiError banner explains why
  // and this stays put so the user can retry.
  const handleDelete = async () => {
    setDeleting(true);
    await onDeleteClient(client.id);
    setDeleting(false);
  };

  return (
    <div>
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm font-medium mb-4" style={{ color: C.inkMuted }}>
        <ArrowLeft size={15} /> All clients
      </button>

      <div className="flex items-start justify-between mb-6">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0" style={{ background: C.navyFaint }}>
            {client.type === "Organisation" ? <Building2 size={22} style={{ color: C.navySoft }} /> : <User size={22} style={{ color: C.navySoft }} />}
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>{client.name}</h1>
            <div className="flex items-center gap-4 mt-1.5 text-[13px]" style={{ color: C.inkMuted }}>
              <span className="flex items-center gap-1"><User size={13} />{client.contact}</span>
              {client.phone && <span className="flex items-center gap-1"><Phone size={13} />{client.phone}</span>}
              {client.email && <span className="flex items-center gap-1"><Mail size={13} />{client.email}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="ghost" icon={Trash2} onClick={() => setConfirmingDelete(true)}>Delete client</Button>
          <Button variant="amber" icon={Plus} onClick={onNewJob}>New job for this client</Button>
        </div>
      </div>

      {confirmingDelete && (
        <Card className="mb-6 p-4" style={{ background: C.rustSoft, border: "none" }}>
          <div className="flex items-center gap-2 text-[13px] font-semibold mb-1" style={{ color: C.rust }}>
            <AlertTriangle size={14} /> Delete {client.name}?
          </div>
          <p className="text-[12px] mb-3" style={{ color: C.inkMuted }}>
            This permanently deletes the client and {client.jobs.length} job{client.jobs.length === 1 ? "" : "s"} — inventory, quotes and communication history included. The enquiry this client came from reopens in Enquiries (or a new one is created if there wasn't one), so nothing about the enquiry itself is lost — but this can't be undone here.
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setConfirmingDelete(false)} disabled={deleting}>Cancel</Button>
            <Button variant="danger" icon={Trash2} onClick={handleDelete} disabled={deleting}>
              {deleting ? "Deleting…" : "Delete client"}
            </Button>
          </div>
        </Card>
      )}

      <Card className="mb-6 p-4">
        <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: C.inkFaint }}>BILLING ADDRESS</div>
        <div className="text-sm" style={{ color: C.ink }}>{client.billingAddress || "Not yet added"}</div>
      </Card>

      <h2 className="font-display text-lg font-bold mb-3" style={{ color: C.ink }}>
        Jobs <span className="font-mono text-sm font-normal" style={{ color: C.inkFaint }}>({client.jobs.length})</span>
      </h2>
      <p className="text-[13px] mb-4" style={{ color: C.inkMuted }}>
        One client, several jobs — each moves through the lifecycle independently.
      </p>

      {client.jobs.length === 0 ? (
        <Card className="p-8 flex flex-col items-center text-center">
          <div className="w-11 h-11 rounded-full flex items-center justify-center mb-3" style={{ background: C.navyFaint }}>
            <FileText size={20} style={{ color: C.navySoft }} />
          </div>
          <div className="text-sm font-semibold mb-1" style={{ color: C.ink }}>No jobs yet</div>
          <div className="text-[13px] mb-4" style={{ color: C.inkMuted }}>Start this client's first move with a survey.</div>
          <Button variant="amber" icon={Plus} onClick={onNewJob}>New job for this client</Button>
        </Card>
      ) : (
        <div className="space-y-3">
          {client.jobs.map((j) => (
            <Card key={j.id} className="p-4 cursor-pointer hover:border-[#CBD1DA]">
              <div onClick={() => onOpenJob(j)}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[13px] font-semibold px-2 py-0.5 rounded" style={{ background: C.navyFaint, color: C.navySoft }}>{j.id}</span>
                    <span className="text-sm font-semibold" style={{ color: C.ink }}>{j.title}</span>
                  </div>
                  <StageBadge stage={j.stage} />
                </div>
                <div className="flex items-center gap-4 text-[13px] mb-4" style={{ color: C.inkMuted }}>
                  <span className="flex items-center gap-1"><MapPin size={13} />{j.from} → {j.to}</span>
                  <span className="flex items-center gap-1"><Calendar size={13} />{formatJobDate(j.date)}</span>
                  {j.cubicFt && <span className="flex items-center gap-1"><Ruler size={13} />{j.cubicFt.toLocaleString()} cu ft</span>}
                </div>
                <StageTracker current={j.stage} size="sm" />
              </div>
            </Card>
          ))}
        </div>
      )}

      <ClientInteractions clientId={client.id} clientEmail={client.email} idToken={idToken} currentUserEmail={currentUserEmail} jobs={client.jobs} />
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Survey
---------------------------------------------------------------- */
function AddItemForm({ onAdd, onCancel }) {
  const [itemName, setItemName] = useState(ITEM_CATALOGUE[0].name);
  const [custom, setCustom] = useState(false);
  const [customName, setCustomName] = useState("");
  const [qty, setQty] = useState(1);
  const [cuft, setCuft] = useState(ITEM_CATALOGUE[0].cuft);
  const [packingCategory, setPackingCategory] = useState("none");

  const handleItemChange = (e) => {
    const val = e.target.value;
    if (val === "__custom__") {
      setCustom(true);
      setCuft(0);
    } else {
      setCustom(false);
      setItemName(val);
      setCuft(ITEM_CATALOGUE.find((i) => i.name === val)?.cuft ?? 0);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const name = custom ? customName.trim() : itemName;
    if (!name) return;
    onAdd(name, Number(qty) || 1, Number(cuft) || 0, packingCategory);
  };

  return (
    <form onSubmit={handleSubmit} className="mt-3 pt-3" style={{ borderTop: `1px solid ${C.border}` }}>
      <div className="flex items-end gap-2 flex-wrap">
        <div style={{ minWidth: 170 }}>
          <select
            value={custom ? "__custom__" : itemName}
            onChange={handleItemChange}
            className="text-[13px] rounded-md px-2 py-1.5 outline-none w-full"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
          >
            {ITEM_CATALOGUE.map((i) => (
              <option key={i.name} value={i.name}>{i.name}</option>
            ))}
            <option value="__custom__">Other…</option>
          </select>
        </div>
        <div style={{ width: 56 }}>
          <input
            type="number"
            min="1"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            title="Quantity"
            className="text-[13px] rounded-md px-2 py-1.5 outline-none w-full"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
          />
        </div>
        <div style={{ width: 76 }}>
          <input
            type="number"
            min="0"
            step="0.5"
            value={cuft}
            onChange={(e) => setCuft(e.target.value)}
            title="Cubic ft each"
            className="text-[13px] rounded-md px-2 py-1.5 outline-none w-full"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
          />
        </div>
        <div style={{ minWidth: 150 }}>
          <select
            value={packingCategory}
            onChange={(e) => setPackingCategory(e.target.value)}
            title="Packing category"
            className="text-[13px] rounded-md px-2 py-1.5 outline-none w-full"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
          >
            {PACKING_CATEGORIES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="text-[12px] font-semibold rounded-md px-3 py-1.5" style={{ background: C.navy, color: "#fff" }}>
          Add
        </button>
        <button type="button" onClick={onCancel} className="text-[12px]" style={{ color: C.inkFaint }}>
          Cancel
        </button>
      </div>
      {custom && (
        <input
          autoFocus
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder="Item name"
          className="text-[13px] rounded-md px-2 py-1.5 outline-none w-full mt-2"
          style={{ border: `1px solid ${C.border}`, color: C.ink, maxWidth: 260 }}
        />
      )}
    </form>
  );
}

// Cubic footage is the one field an AI-detected (or just eyeballed) item is
// most likely to have wrong, and packing category needs to be settable per
// item, not just at creation — so both are edited in place here rather than
// requiring a delete-and-re-add. item_name/room stay fixed (see
// updateInventoryItem in data-api): if the name's wrong, remove it and add
// the right one instead of silently relabelling what the survey captured.
function InventoryItemRow({ item, onUpdate, onDelete, copyMode, alsoInPhotos }) {
  const [cuftDraft, setCuftDraft] = useState(String(item.cubic_ft));

  useEffect(() => {
    setCuftDraft(String(item.cubic_ft));
  }, [item.cubic_ft]);

  const commitCuft = () => {
    const val = Number(cuftDraft);
    if (Number.isFinite(val) && val >= 0 && val !== Number(item.cubic_ft)) {
      onUpdate(item.id, { cubicFt: val });
    } else {
      setCuftDraft(String(item.cubic_ft));
    }
  };

  // Native HTML5 drag-and-drop — Adam surveys on a Windows tablet (see
  // CameraCaptureModal), and Chromium on Windows translates touch/pen drag
  // gestures into real dragstart/drop events, unlike iOS Safari which never
  // fires them for touch at all. Only draggable in copy mode so the rest of
  // the survey (scrolling room-to-room, tapping into the qty input) isn't
  // fighting drag gesture detection the rest of the time.
  const handleDragStart = (e) => {
    e.dataTransfer.setData("text/plain", item.id);
    e.dataTransfer.effectAllowed = "move";
  };

  const packing = PACKING_BY_VALUE[item.packing_category] || PACKING_BY_VALUE.none;

  return (
    <div
      className="py-2"
      style={{ borderBottom: `1px solid ${C.border}` }}
      draggable={copyMode}
      onDragStart={copyMode ? handleDragStart : undefined}
    >
      <div className="flex items-center gap-1.5 text-[13px]">
        {copyMode && <GripVertical size={13} className="shrink-0 cursor-grab" style={{ color: C.inkFaint }} />}
        <span className="flex-1 min-w-0" style={{ color: C.ink }}>{item.item_name}</span>
        {copyMode && <FieldCopyButton value={item.item_name} title="Copy description" />}
        {alsoInPhotos && alsoInPhotos.length > 0 && (
          <span
            className="shrink-0 text-[10px] font-mono"
            style={{ color: C.inkFaint }}
            title={`Also visible in Photo ${alsoInPhotos.join(", ")}`}
          >
            also Photo {alsoInPhotos.join(", ")}
          </span>
        )}
        <button onClick={() => onDelete(item.id)} title="Remove item" style={{ color: C.inkFaint }}>
          <Trash2 size={13} />
        </button>
      </div>
      {/* Stacked below md (same breakpoint the rest of the app treats as
         the phone/tablet line) — side by side, the packing select and the
         qty/cuft group together routinely ran wider than a phone screen,
         forcing a horizontal scroll just to reach the total. */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1.5 mt-1.5">
        <div className="flex items-center gap-1 self-start">
          <select
            value={item.packing_category}
            onChange={(e) => onUpdate(item.id, { packingCategory: e.target.value })}
            title="Packing category"
            className="text-[11px] font-mono font-semibold rounded px-1.5 py-0.5 outline-none"
            style={{ background: packing.bg, color: packing.fg, border: "none" }}
          >
            {PACKING_CATEGORIES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
          {copyMode && <FieldCopyButton value={packing.label} title="Copy packaging type" />}
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[12px] shrink-0" style={{ color: C.inkMuted }}>
          <span>× {item.qty}</span>
          {copyMode && <FieldCopyButton value={item.qty} title="Copy quantity" />}
          <input
            type="number"
            min="0"
            step="0.5"
            value={cuftDraft}
            onChange={(e) => setCuftDraft(e.target.value)}
            onBlur={commitCuft}
            title="Cubic ft each"
            className="w-14 text-right rounded px-1 py-0.5 outline-none"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
          />
          {copyMode && <FieldCopyButton value={cuftDraft} title="Copy cubic ft" />}
          <span>ft³ = <span className="font-semibold" style={{ color: C.ink }}>{(item.cubic_ft * item.qty).toLocaleString()}</span></span>
        </div>
      </div>
    </div>
  );
}

// A room's item list, either flat or grouped by which photo each item was
// actually detected in (item.photo_urls, set from Bedrock's photo_indices
// — see survey-ai/index.mjs and AiRoomScanner's scanFiles). Its own
// component rather than inlined in the room .map() above it, so each
// room card gets its own independent PhotoLightbox/usePhotoLightbox
// instance — the same way any other list-rendered component owns its own
// hook state.
function RoomItemsList({ items, roomPhotos, groupByPhoto, onUpdate, onDelete, copyMode }) {
  const lb = usePhotoLightbox();
  // Once an item is dragged into the "Copied to MoveMan" panel it's
  // tracked there instead of here — showing it in both places at once is
  // exactly the kind of duplicate-looking clutter this list exists to
  // avoid. Dragging it back out of the panel clears copied_to_moveman and
  // it reappears in this list on the next render.
  const visibleItems = items.filter((it) => !it.copied_to_moveman);
  if (items.length === 0) return null;
  if (visibleItems.length === 0) {
    return (
      <p className="text-[13px] py-2" style={{ color: C.inkFaint }}>
        Every item in this room has been copied to MoveMan.
      </p>
    );
  }

  if (!groupByPhoto) {
    return (
      <div className="space-y-1">
        {visibleItems.map((it) => (
          <InventoryItemRow key={it.id} item={it} onUpdate={onUpdate} onDelete={onDelete} copyMode={copyMode} />
        ))}
      </div>
    );
  }

  // Union of job_photos for this room and any photo_urls an item points
  // to that aren't in that list — defensive against the two ever
  // desyncing (they're written together by the same accept step today,
  // but nothing enforces that at the data layer), rather than an item
  // silently vanishing from both the group it belongs in and the
  // "added without a photo" bucket if that ever happens.
  const knownUrls = new Set(roomPhotos.map((p) => p.url));
  const extraUrls = [...new Set(visibleItems.flatMap((it) => it.photo_urls || []).filter((u) => !knownUrls.has(u)))];
  const effectivePhotos = [...roomPhotos, ...extraUrls.map((url) => ({ url }))];
  const photoUrls = effectivePhotos.map((p) => p.url);
  const photoNumberOf = (url) => effectivePhotos.findIndex((p) => p.url === url) + 1;

  // An item confirmed by more than one photo used to render once PER
  // photo it appeared in — the same name in two or three boxes at once,
  // which reads as separate physical items rather than one item seen from
  // several angles. Each item now renders exactly once, under the
  // lowest-numbered photo it's attributed to (`assigned` tracks that
  // across the ordered .map below); InventoryItemRow gets the rest of its
  // photo numbers to show as a small "also in Photo N" note instead.
  const assigned = new Set();
  const groups = effectivePhotos
    .map((photo, i) => ({
      photo,
      index: i,
      items: visibleItems.filter((it) => {
        if (!(it.photo_urls || []).includes(photo.url) || assigned.has(it.id)) return false;
        assigned.add(it.id);
        return true;
      }),
    }))
    .filter((g) => g.items.length > 0);
  const unattributed = visibleItems.filter((it) => !(it.photo_urls || []).length);

  return (
    <div className="space-y-2.5">
      {/* Each group is its own coloured box, not just a thumbnail floating
         next to some rows — with many items an unboxed layout made it
         genuinely hard to tell where one photo's items ended and the next
         one's began. The PHOTO N label is redundant with the box for a
         single group, but ties directly back to the lightbox's own
         "N / total" counter once there's more than one. */}
      {groups.map((g, i) => (
        <div key={g.photo.id || g.photo.url} className="flex gap-3 p-2.5 rounded-lg" style={{ background: C.tealSoft }}>
          <div className="shrink-0 flex flex-col items-center gap-1">
            <button
              onClick={() => lb.open(g.index)}
              className="w-16 h-16 rounded-md overflow-hidden block"
              style={{ background: C.navyFaint, border: `1px solid ${C.border}` }}
              title="Open photo"
            >
              <img src={g.photo.url} alt="" className="w-full h-full object-cover" />
            </button>
            <span className="text-[10px] font-mono font-semibold tracking-wide" style={{ color: C.teal }}>PHOTO {i + 1}</span>
          </div>
          <div className="flex-1 min-w-0 space-y-1 pt-0.5">
            {g.items.map((it) => {
              const otherPhotos = (it.photo_urls || []).map(photoNumberOf).filter((n) => n > 0 && n !== i + 1);
              return (
                <InventoryItemRow
                  key={it.id}
                  item={it}
                  onUpdate={onUpdate}
                  onDelete={onDelete}
                  copyMode={copyMode}
                  alsoInPhotos={otherPhotos}
                />
              );
            })}
          </div>
        </div>
      ))}
      {/* Always shown when non-empty, even with zero photo groups above —
         a room whose items were all added by hand (or scanned before this
         table existed) would otherwise render identically to "All items"
         with nothing explaining why nothing's grouped, which just looks
         like the toggle silently doing nothing. */}
      {unattributed.length > 0 && (
        <div className="p-2.5 rounded-lg" style={{ background: C.surfaceSunk }}>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>
            NO PHOTO ATTACHED
          </div>
          <div className="space-y-1">
            {unattributed.map((it) => (
              <InventoryItemRow key={it.id} item={it} onUpdate={onUpdate} onDelete={onDelete} copyMode={copyMode} />
            ))}
          </div>
        </div>
      )}
      {lb.index !== null && <PhotoLightbox urls={photoUrls} index={lb.index} onClose={lb.close} onNavigate={lb.navigate} />}
    </div>
  );
}

// Small segmented toggle shared by SurveyView/SurveyorSurveyView — one
// piece of view state controls every room's card at once, rather than a
// per-room toggle, since "how do I want to read items right now" is a
// reading-mode preference, not something that naturally varies room to
// room within the same walkthrough.
function ItemsByPhotoToggle({ groupByPhoto, onChange }) {
  return (
    <div className="inline-flex rounded-lg p-0.5" style={{ background: C.surfaceSunk }}>
      {[
        { value: false, label: "All items" },
        { value: true, label: "By photo" },
      ].map((opt) => (
        <button
          key={opt.label}
          onClick={() => onChange(opt.value)}
          className="px-2.5 py-1 rounded-md text-[12px] font-semibold"
          style={{
            background: groupByPhoto === opt.value ? C.surface : "transparent",
            color: groupByPhoto === opt.value ? C.ink : C.inkFaint,
            boxShadow: groupByPhoto === opt.value ? "0 1px 2px rgba(23,27,35,0.08)" : "none",
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// Turns on the MoveMan copy workflow across every room card: each item
// grows a "Copy" button and drag handle, and the panel that tracks what's
// already gone across appears (desktop/tablet only — see MoveManPanel).
// Off by default so the room cards stay as uncluttered as before for
// anyone not mid-copy.
function MoveManModeToggle({ copyMode, onChange, copiedCount }) {
  return (
    <button
      onClick={() => onChange(!copyMode)}
      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold"
      style={{
        background: copyMode ? C.navy : C.surfaceSunk,
        color: copyMode ? "#fff" : C.inkFaint,
      }}
    >
      <Copy size={13} />
      Copy to MoveMan
      {copiedCount > 0 && (
        <span
          className="rounded-full px-1.5 text-[10px] font-mono font-semibold"
          style={{ background: copyMode ? "rgba(255,255,255,0.22)" : C.navyFaint, color: copyMode ? "#fff" : C.navySoft }}
        >
          {copiedCount}
        </span>
      )}
    </button>
  );
}

// Desktop/tablet-only sidebar (see the md:hidden wrapper in
// SurveyorSurveyView — drag-and-drop on a phone-sized list is fiddly, and
// there isn't room for a second column anyway). Items land here by being
// dragged in from any room's card once Adam has copied their text into
// MoveMan, purely as a manual "where was I" checklist — there's no
// MoveMan API yet, so nothing here talks to MoveMan itself. Persisted via
// item.copied_to_moveman (not local state) so the checklist survives a
// lost connection, a refresh, or Adam picking the survey back up tomorrow.
function MoveManPanel({ items, onDrop, onRemove }) {
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const itemId = e.dataTransfer.getData("text/plain");
    if (itemId) onDrop(itemId);
  };

  return (
    <aside className="hidden md:block md:w-72 md:shrink-0 md:sticky md:top-4">
      <Card className="p-4">
        <div className="flex items-center gap-1.5 mb-1">
          <Copy size={14} style={{ color: C.navySoft }} />
          <h2 className="text-[13px] font-bold" style={{ color: C.ink }}>Copied to MoveMan</h2>
        </div>
        <p className="text-[11px] mb-3" style={{ color: C.inkFaint }}>
          Drag an item here once you've pasted it into MoveMan.
        </p>
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className="rounded-lg p-2 min-h-[120px]"
          style={{
            background: dragOver ? C.tealSoft : C.surfaceSunk,
            border: `1.5px dashed ${dragOver ? C.teal : C.border}`,
          }}
        >
          {items.length === 0 ? (
            <p className="text-[11px] text-center py-6" style={{ color: C.inkFaint }}>Nothing copied yet</p>
          ) : (
            <div className="space-y-1.5">
              {items.map((it) => (
                <div
                  key={it.id}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px]"
                  style={{ background: C.surface, border: `1px solid ${C.border}` }}
                >
                  <CheckCircle2 size={12} className="shrink-0" style={{ color: C.teal }} />
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-semibold" style={{ color: C.ink }}>{it.item_name}</div>
                    <div className="truncate" style={{ color: C.inkFaint }}>{it.room}</div>
                  </div>
                  <button onClick={() => onRemove(it.id)} title="Move back out" className="shrink-0" style={{ color: C.inkFaint }}>
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </aside>
  );
}

// Phone camera photos routinely run 3-10MB — resized client-side before it
// ever leaves the browser, both to keep the upload fast on a mobile
// connection standing in someone's living room, and because the Lambda
// caps accepted photos at 5MB. Canvas-based rather than a library: this is
// the only place in the app that needs it.
// Defaults tuned for AiRoomScanner sending up to MAX_SCAN_PHOTOS photos in
// one request — API Gateway's HTTP API has a fixed 10MB request body cap
// with no way to raise it, so keeping each resized photo well under 1MB
// (before base64's ~33% inflation) leaves real headroom even at 6 photos,
// where the older single-photo defaults (1400px/0.75) could occasionally
// have pushed a full batch close to that ceiling.
function resizeImageFile(file, maxDim = 1200, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the photo"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not read the photo"));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve({ base64: dataUrl.split(",")[1], contentType: "image/jpeg" });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const MAX_SCAN_PHOTOS = 6;

// Real in-app camera capture — NOT the HTML `capture` attribute on an
// `<input type="file">`. That attribute is a mobile-OS-only convention:
// Android/iOS browsers use it to jump straight into the camera app, but
// desktop browser engines never implemented it, including Edge/Chrome on
// Windows — a Windows tablet is running a desktop engine regardless of
// having a touchscreen and a camera, so `capture="environment"` there
// silently does nothing and the OS just shows its normal file browser.
// getUserMedia has none of that ambiguity: it's a real camera stream,
// same API, same behaviour, on every platform that has a camera at all.
function CameraCaptureModal({ onCapture, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useBodyScrollLock();

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch((err) => setError(err.message || "Could not access the camera"));
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        onCapture(new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 flex flex-col items-center justify-center"
      style={{ background: "rgba(10,12,16,0.96)", zIndex: 100, height: "100dvh", width: "100dvw" }}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 w-9 h-9 rounded-full flex items-center justify-center"
        style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}
        aria-label="Close"
      >
        <X size={20} />
      </button>
      {error ? (
        <div className="text-center px-6 max-w-xs">
          <p className="text-sm mb-3" style={{ color: "#fff" }}>{error}</p>
          <p className="text-[12px] mb-4" style={{ color: "rgba(255,255,255,0.7)" }}>Use "Upload photos" instead if the camera isn't available.</p>
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
      ) : (
        <>
          {/* dvh/dvw, not vh/vw — same largest-possible-viewport problem
             fixed in PhotoLightbox: on Android Chrome a plain vh can
             render taller than what's actually visible, pushing the
             shutter button below the fold. */}
          <video ref={videoRef} playsInline muted className="max-w-[92dvw] max-h-[68dvh] rounded-lg" />
          <button
            onClick={handleCapture}
            disabled={!ready}
            className="mt-6 w-16 h-16 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "#fff", opacity: ready ? 1 : 0.4 }}
            aria-label="Take photo"
          >
            <div className="w-[52px] h-[52px] rounded-full" style={{ border: `3px solid ${C.navy}` }} />
          </button>
        </>
      )}
    </div>,
    document.body
  );
}

// The real version of what AI_VIDEO_DEMOS only illustrates on the
// dashboard — real photos, taken in front of the customer, actually
// analyzed by Bedrock (see infra/lambda/survey-ai), with the result
// landing as a normal reviewable checklist rather than being written
// straight to the inventory.
//
// "Take photo" opens CameraCaptureModal (getUserMedia) and scans that
// one photo immediately; "Upload photos" opens the OS file picker,
// allows selecting up to MAX_SCAN_PHOTOS, and batches them into one
// Bedrock call (useful for several angles of the same room). Both are
// explicit buttons, not a device/viewport guess.
function AiRoomScanner({ room, jobId, idToken, onItemsAccepted, onPhotoAdded }) {
  const libraryInputRef = useRef(null);
  const [showCamera, setShowCamera] = useState(false);
  const [status, setStatus] = useState("idle"); // idle | picking | scanning | reviewing | error
  const [photos, setPhotos] = useState([]); // [{file, previewUrl}] — library batch only
  const [error, setError] = useState("");
  const [detected, setDetected] = useState([]);
  const [selected, setSelected] = useState({});
  const [adding, setAdding] = useState(false);
  const [scanCount, setScanCount] = useState(1); // for the "Analysing photo(s)…" label

  const revokePreviews = (list) => list.forEach((p) => URL.revokeObjectURL(p.previewUrl));

  const scanFiles = async (files) => {
    setScanCount(files.length);
    setStatus("scanning");
    setError("");
    try {
      const resized = await Promise.all(files.map((f) => resizeImageFile(f)));
      const result = await api.analyzeSurveyPhoto(idToken, jobId, {
        room,
        photos: resized.map(({ base64, contentType }) => ({ photoBase64: base64, contentType })),
      });
      if (result.photoUrls?.length) onPhotoAdded(result.photoUrls);
      // Resolve each item's photoIndices (0-based, from survey-ai) into the
      // actual URLs that just got uploaded — this is what lets the
      // items-by-photo toggle downstream group an item under the photo(s)
      // it was actually detected in, not just "somewhere in this scan".
      const items = (result.items || []).map((item) => ({
        ...item,
        photoUrls: (item.photoIndices || []).map((idx) => result.photoUrls?.[idx]).filter(Boolean),
      }));
      setDetected(items);
      setSelected(Object.fromEntries(items.map((_, i) => [i, true])));
      if (result.error) setError(result.error);
      setStatus("reviewing");
    } catch (err) {
      setError(err.message);
      setStatus("error");
    }
  };

  // Only ever triggered by the library input now (camera capture goes
  // through CameraCaptureModal directly) — always the batch/review path,
  // even for a single file picked from the library.
  const handleFilePicked = (e) => {
    const chosen = Array.from(e.target.files || []);
    e.target.value = "";
    if (chosen.length === 0) return;
    setStatus("picking");
    setPhotos((prev) => {
      const remaining = MAX_SCAN_PHOTOS - prev.length;
      const added = chosen.slice(0, Math.max(remaining, 0)).map((file) => ({ file, previewUrl: URL.createObjectURL(file) }));
      return [...prev, ...added];
    });
  };

  const handleCameraCapture = (file) => {
    setShowCamera(false);
    scanFiles([file]);
  };

  const removePhoto = (i) => {
    setPhotos((prev) => {
      revokePreviews(prev.filter((_, idx) => idx === i));
      const next = prev.filter((_, idx) => idx !== i);
      if (next.length === 0) setStatus("idle");
      return next;
    });
  };

  const resetPicker = () => {
    revokePreviews(photos);
    setPhotos([]);
    setStatus("idle");
  };

  const handleScan = () => {
    const files = photos.map((p) => p.file);
    revokePreviews(photos);
    setPhotos([]);
    scanFiles(files);
  };

  const selectedCount = detected.filter((_, i) => selected[i]).length;

  const handleAdd = async () => {
    setAdding(true);
    try {
      await onItemsAccepted(detected.filter((_, i) => selected[i]));
      setStatus("idle");
      setDetected([]);
      setSelected({});
      setError("");
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="mt-3 pt-3" style={{ borderTop: `1px solid ${C.border}` }}>
      <input ref={libraryInputRef} type="file" accept="image/*" multiple onChange={handleFilePicked} className="hidden" />
      {status === "idle" && (
        <div className="flex items-center gap-4">
          <button onClick={() => setShowCamera(true)} className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: C.teal }}>
            <Camera size={12} /> Take photo
          </button>
          <button onClick={() => libraryInputRef.current?.click()} className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: C.navySoft }}>
            <Sparkles size={12} /> Upload photos
          </button>
        </div>
      )}
      {showCamera && <CameraCaptureModal onCapture={handleCameraCapture} onClose={() => setShowCamera(false)} />}
      {status === "picking" && (
        <div>
          <div className="flex items-center gap-2 flex-wrap mb-2">
            {photos.map((p, i) => (
              <div key={p.previewUrl} className="relative w-14 h-14 rounded-md overflow-hidden shrink-0" style={{ border: `1px solid ${C.border}` }}>
                <img src={p.previewUrl} alt="" className="w-full h-full object-cover" />
                <button
                  onClick={() => removePhoto(i)}
                  className="absolute top-0 right-0 w-4 h-4 flex items-center justify-center rounded-bl"
                  style={{ background: "rgba(23,27,35,0.65)", color: "#fff" }}
                  aria-label="Remove photo"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            {photos.length < MAX_SCAN_PHOTOS && (
              <button
                onClick={() => libraryInputRef.current?.click()}
                className="w-14 h-14 rounded-md flex items-center justify-center shrink-0"
                style={{ border: `1px dashed ${C.borderStrong}`, color: C.inkFaint }}
                aria-label="Add more photos"
              >
                <Plus size={16} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button variant="amber" onClick={handleScan}>
              Scan {photos.length} photo{photos.length === 1 ? "" : "s"}
            </Button>
            <button onClick={resetPicker} className="text-[12px]" style={{ color: C.inkFaint }}>Clear</button>
          </div>
          <p className="text-[11px] mt-1.5" style={{ color: C.inkFaint }}>
            Up to {MAX_SCAN_PHOTOS} photos of the same room from different angles — analysed together in one pass.
          </p>
        </div>
      )}
      {status === "scanning" && (
        <div className="flex items-center gap-2 text-[12px]" style={{ color: C.inkMuted }}>
          <span className="w-3 h-3 rounded-full border-2 inline-block animate-spin" style={{ borderColor: C.teal, borderTopColor: "transparent" }} />
          {scanCount === 1 ? "Analysing photo…" : "Analysing photos…"}
        </div>
      )}
      {status === "reviewing" && (
        <div className="p-3 rounded-lg" style={{ background: C.tealSoft }}>
          <div className="flex items-center gap-1.5 mb-2 text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.teal }}>
            <Sparkles size={12} /> AI DETECTED {detected.length} ITEM{detected.length === 1 ? "" : "S"} — REVIEW BEFORE ADDING
          </div>
          {error && <p className="text-[12px] mb-2" style={{ color: C.rust }}>{error}</p>}
          {detected.length === 0 ? (
            <p className="text-[12px] mb-2" style={{ color: C.inkMuted }}>No items detected — the photo's still been saved, add items by hand below.</p>
          ) : (
            <div className="space-y-1 mb-3">
              {detected.map((item, i) => (
                <label key={i} className="flex items-center justify-between gap-2 py-1 cursor-pointer">
                  <span className="flex items-center gap-2 text-[12.5px] min-w-0" style={{ color: selected[i] ? C.ink : C.inkFaint }}>
                    <input type="checkbox" checked={!!selected[i]} onChange={() => setSelected((s) => ({ ...s, [i]: !s[i] }))} className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.name}{item.qty > 1 ? ` ×${item.qty}` : ""}</span>
                  </span>
                  <span className="text-[11px] font-mono shrink-0" style={{ color: C.inkFaint }}>{(item.cuft * item.qty).toLocaleString()} ft³</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            {detected.length > 0 && (
              <Button variant="amber" onClick={handleAdd} disabled={adding || selectedCount === 0}>
                {adding ? "Adding…" : `Add ${selectedCount} item${selectedCount === 1 ? "" : "s"}`}
              </Button>
            )}
            <Button variant="ghost" onClick={() => { setStatus("idle"); setDetected([]); setError(""); }}>
              {detected.length === 0 ? "Dismiss" : "Discard"}
            </Button>
          </div>
        </div>
      )}
      {status === "error" && (
        <div className="text-[12px]" style={{ color: C.rust }}>
          {error}
          <button onClick={() => setStatus("idle")} className="ml-2 font-semibold" style={{ color: C.navySoft }}>Try again</button>
        </div>
      )}
    </div>
  );
}

function SurveyView({ job, setScreen, onAddInventoryItem, onUpdateInventoryItem, onDeleteInventoryItem, onUpdateJobField, onAddJobPhotos, idToken }) {
  const [addingRoom, setAddingRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [pendingRooms, setPendingRooms] = useState([]);
  const [addingItemRoom, setAddingItemRoom] = useState(null);
  const [notes, setNotes] = useState(job.notes || "");
  const [savingNotes, setSavingNotes] = useState(false);
  const [groupByPhoto, setGroupByPhoto] = useState(false);

  const inventory = job.inventory || [];
  // Also pulls rooms from job.photos, not just inventory — a scan that
  // finds zero items (or whose items haven't been accepted yet) still
  // took a real photo worth keeping, and the room it belongs to needs a
  // card to show that photo in even before anything's in the inventory.
  const roomNames = [...new Set([...pendingRooms, ...inventory.map((i) => i.room), ...(job.photos || []).map((p) => p.room)])];
  const total = inventory.reduce((sum, i) => sum + i.cubic_ft * i.qty, 0);

  const handleAddRoom = (e) => {
    e.preventDefault();
    const name = newRoomName.trim();
    if (!name || roomNames.includes(name)) return;
    setPendingRooms((r) => [...r, name]);
    setNewRoomName("");
    setAddingRoom(false);
  };

  const handleAddItem = async (room, itemName, qty, cuft, packingCategory) => {
    await onAddInventoryItem(room, itemName, qty, cuft, packingCategory);
    setAddingItemRoom(null);
  };

  // AiRoomScanner hands back {name,qty,cuft,packing_category,photoUrls}
  // objects — added one at a time through the exact same onAddInventoryItem
  // every other item in this screen goes through (photoUrls just tags
  // which photo(s) it came from), so an AI-detected row and a hand-typed
  // one are identical once they land in the inventory.
  const handleAiItemsAccepted = async (room, items) => {
    for (const item of items) {
      await onAddInventoryItem(room, item.name, item.qty, item.cuft, item.packing_category, null, item.photoUrls);
    }
  };

  const handleNotesBlur = () => {
    if (notes === (job.notes || "")) return;
    setSavingNotes(true);
    onUpdateJobField({ notes }).finally(() => setSavingNotes(false));
  };

  return (
    <div className="grid grid-cols-[1.6fr_1fr] gap-6">
      <div>
        <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-bold" style={{ color: C.ink }}>Inventory</h2>
            <ItemsByPhotoToggle groupByPhoto={groupByPhoto} onChange={setGroupByPhoto} />
          </div>
          {addingRoom ? (
            <form onSubmit={handleAddRoom} className="flex items-center gap-2">
              <input
                autoFocus
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="Room name"
                className="text-[13px] rounded-md px-2 py-1.5 outline-none"
                style={{ border: `1px solid ${C.border}`, color: C.ink }}
              />
              <button type="submit" className="text-[12px] font-semibold" style={{ color: C.navy }}>Add</button>
              <button type="button" onClick={() => setAddingRoom(false)} className="text-[12px]" style={{ color: C.inkFaint }}>Cancel</button>
            </form>
          ) : (
            <Button variant="ghost" icon={Plus} onClick={() => setAddingRoom(true)}>Add room</Button>
          )}
        </div>

        {roomNames.length === 0 && (
          <Card className="p-8 text-center">
            <p className="text-sm" style={{ color: C.inkFaint }}>No rooms yet — add one to start building the inventory.</p>
          </Card>
        )}

        <div className="space-y-4">
          {roomNames.map((room) => {
            const items = inventory.filter((i) => i.room === room);
            const roomTotal = items.reduce((sum, i) => sum + i.cubic_ft * i.qty, 0);
            const roomPhotos = (job.photos || []).filter((p) => p.room === room);
            return (
              <Card key={room} className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-semibold text-sm" style={{ color: C.ink }}>{room}</div>
                  {roomTotal > 0 && <div className="font-mono text-[12px]" style={{ color: C.inkMuted }}>{roomTotal} cu ft</div>}
                </div>
                <RoomItemsList
                  items={items}
                  roomPhotos={roomPhotos}
                  groupByPhoto={groupByPhoto}
                  onUpdate={onUpdateInventoryItem}
                  onDelete={onDeleteInventoryItem}
                />
                {addingItemRoom === room ? (
                  <AddItemForm onAdd={(name, qty, cuft, packingCategory) => handleAddItem(room, name, qty, cuft, packingCategory)} onCancel={() => setAddingItemRoom(null)} />
                ) : (
                  <button
                    onClick={() => setAddingItemRoom(room)}
                    className="flex items-center gap-1 text-[12px] font-semibold mt-3"
                    style={{ color: C.navySoft }}
                  >
                    <Plus size={12} /> Add item to {room.toLowerCase()}
                  </button>
                )}
                {/* Grouped-by-photo mode already shows each photo inline
                   next to the items it produced — this flat strip would
                   just repeat them a second time. */}
                {!groupByPhoto && <RoomPhotoStrip photos={roomPhotos} />}
                <AiRoomScanner
                  room={room}
                  jobId={job.id}
                  idToken={idToken}
                  onItemsAccepted={(items) => handleAiItemsAccepted(room, items)}
                  onPhotoAdded={(urls) => onAddJobPhotos(room, urls)}
                />
              </Card>
            );
          })}
        </div>
      </div>

      <div className="space-y-4">
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>RUNNING VOLUME</div>
          <div className="font-display text-3xl font-bold" style={{ color: C.navy }}>{total.toLocaleString()} <span className="text-base font-normal" style={{ color: C.inkMuted }}>cu ft</span></div>
          <div className="text-[12px] mt-1" style={{ color: C.inkMuted }}>Auto-calculated from item catalogue as you add inventory</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>ACCESS NOTES</div>
          <textarea
            rows={4}
            placeholder="Parking, stairs, lift access, permits required…"
            className="w-full text-[13px] rounded-lg p-2.5 outline-none resize-none"
            style={{ border: `1px solid ${C.border}`, color: C.ink }}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={handleNotesBlur}
          />
          {savingNotes && <div className="text-[11px] mt-1" style={{ color: C.inkFaint }}>Saving…</div>}
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>PHOTOS</div>
          <PhotoGrid urls={job.photoUrls} emptyLabel="Photo upload isn't wired up yet." />
        </Card>
        <Button variant="amber" className="w-full justify-center" onClick={() => setScreen("quote")}>
          Continue to quote
        </Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Quote builder
---------------------------------------------------------------- */
function QuoteView({ job, setScreen, onSaveQuote, onRecordQuoteDecision }) {
  const [modifiers, setModifiers] = useState({ stairs: true, ulez: false, packing: true, storage: false, weekend: false });
  const [saving, setSaving] = useState(null); // "draft" | "send" | null
  const [deciding, setDeciding] = useState(null); // "accepted" | "declined" | null
  const rate = 1.35;

  // Real inventory once a survey's been started; falls back to whatever
  // cubic_ft the job already had (e.g. carried over from a converted
  // enquiry) if no items have been added yet.
  const inventoryTotal = (job.inventory || []).reduce((sum, i) => sum + i.cubic_ft * i.qty, 0);
  const cuft = inventoryTotal || job.cubicFt || 0;
  const base = cuft * rate;

  // Per-item packing plan from the Survey tab, summarised here rather than
  // re-derived — this is what the crew actually preps against, separate
  // from the flat "Full packing materials" surcharge below (a whole-job
  // materials charge, not a room-by-room plan).
  const packingBreakdown = PACKING_CATEGORIES.map((p) => ({
    ...p,
    count: (job.inventory || []).filter((i) => (i.packing_category || "none") === p.value).reduce((sum, i) => sum + i.qty, 0),
  })).filter((p) => p.count > 0);
  const mods = [
    { key: "stairs", label: "No lift / stairs surcharge", amount: 85 },
    { key: "ulez", label: "ULEZ / congestion zone", amount: 30 },
    { key: "packing", label: "Full packing materials", amount: 140 },
    { key: "storage", label: "Interim storage (per week)", amount: 65 },
    { key: "weekend", label: "Weekend surcharge", amount: 95 },
  ];
  const modTotal = mods.filter((m) => modifiers[m.key]).reduce((a, m) => a + m.amount, 0);
  const total = base + modTotal;

  const describeModifiers = () => {
    const active = mods.filter((m) => modifiers[m.key]).map((m) => m.label);
    return active.length ? `Modifiers: ${active.join(", ")}` : "No modifiers applied";
  };

  const handleSave = async (kind) => {
    setSaving(kind);
    try {
      await onSaveQuote({
        cubicFt: cuft,
        quoteTotal: total,
        changeDescription: kind === "send" ? `Quote sent to client — ${describeModifiers()}` : `Draft saved — ${describeModifiers()}`,
        advanceStage: kind === "send",
      });
    } finally {
      setSaving(null);
    }
  };

  const handleDecision = async (decision) => {
    setDeciding(decision);
    try {
      await onRecordQuoteDecision(decision);
    } finally {
      setDeciding(null);
    }
  };

  return (
    <div className="grid grid-cols-[1.6fr_1fr] gap-6">
      <div>
        <Card className="p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>VOLUME (FROM SURVEY)</div>
            <button onClick={() => setScreen("survey")} className="text-[12px] font-semibold" style={{ color: C.navySoft }}>Edit</button>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold" style={{ color: C.ink }}>{cuft.toLocaleString()}</span>
            <span className="text-sm" style={{ color: C.inkMuted }}>cu ft × £{rate.toFixed(2)}/cu ft</span>
            <span className="ml-auto font-mono text-sm font-semibold" style={{ color: C.ink }}>£{base.toFixed(2)}</span>
          </div>
          {cuft === 0 && (
            <p className="text-[12px] mt-2" style={{ color: C.rust }}>No inventory captured yet — add rooms/items in the Survey tab first.</p>
          )}
        </Card>

        {packingBreakdown.length > 0 && (
          <Card className="p-4 mb-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>PACKING PLAN</div>
            <div className="flex items-center gap-2 flex-wrap">
              {packingBreakdown.map((p) => (
                <span
                  key={p.value}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold"
                  style={{ background: p.bg, color: p.fg }}
                >
                  {p.count} × {p.label}
                </span>
              ))}
            </div>
          </Card>
        )}

        {job.photoUrls && job.photoUrls.length > 0 && (
          <Card className="p-4 mb-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>SURVEY PHOTOS</div>
              <button onClick={() => setScreen("survey")} className="text-[12px] font-semibold" style={{ color: C.navySoft }}>View in survey</button>
            </div>
            <PhotoGrid urls={job.photoUrls} />
          </Card>
        )}

        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>ADDITIONAL SERVICES &amp; MODIFIERS</div>
          <div className="space-y-1">
            {mods.map((m) => (
              <label key={m.key} className="flex items-center justify-between py-2 cursor-pointer" style={{ borderBottom: `1px solid ${C.border}` }}>
                <span className="flex items-center gap-2.5 text-[13px]" style={{ color: C.ink }}>
                  <input
                    type="checkbox"
                    checked={modifiers[m.key]}
                    onChange={() => setModifiers((s) => ({ ...s, [m.key]: !s[m.key] }))}
                    className="w-4 h-4"
                  />
                  {m.label}
                </span>
                <span className="font-mono text-[13px]" style={{ color: C.inkMuted }}>+£{m.amount.toFixed(2)}</span>
              </label>
            ))}
          </div>
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="p-4" style={{ background: C.navy, border: "none" }}>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: "#8FA0C6" }}>QUOTE TOTAL</div>
          <div className="font-display text-3xl font-bold text-white">£{total.toFixed(2)}</div>
          <div className="text-[12px] mt-1" style={{ color: "#8FA0C6" }}>inc. VAT · Quote #{job.id}-v{job.quoteVersion || 1}</div>
        </Card>

        {job.quoteHistory && job.quoteHistory.length > 0 && (
          <Card className="p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>
              <History size={12} /> VERSION HISTORY
            </div>
            <div className="space-y-3">
              {job.quoteHistory.map((h) => (
                <div key={h.id} className="flex gap-2.5 text-[12px]">
                  <span className="font-mono font-semibold shrink-0" style={{ color: C.navySoft }}>v{h.version}</span>
                  <div>
                    <div style={{ color: C.ink }}>{h.change_description}</div>
                    <div style={{ color: C.inkFaint }}>{h.who} · {new Date(h.changed_at).toLocaleDateString()}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {job.quoteStatus === "sent" && (
          <Card className="p-4" style={{ background: C.amberSoft, border: "none" }}>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: C.amber }}>
              <Clock size={14} /> Awaiting client approval
            </div>
            <p className="text-[12px] mt-1 mb-3" style={{ color: C.inkMuted }}>
              Record the client's decision once they've responded — approving moves this job on to Scheduled.
            </p>
            <div className="flex gap-2">
              <Button
                variant="amber"
                className="flex-1 justify-center"
                disabled={deciding !== null}
                onClick={() => handleDecision("accepted")}
              >
                {deciding === "accepted" ? "Saving…" : "Client approved"}
              </Button>
              <Button
                variant="ghost"
                className="flex-1 justify-center"
                disabled={deciding !== null}
                onClick={() => handleDecision("declined")}
              >
                {deciding === "declined" ? "Saving…" : "Client declined"}
              </Button>
            </div>
          </Card>
        )}

        {job.quoteStatus === "accepted" && (
          <Card className="p-4 flex items-center gap-2" style={{ background: C.tealSoft, border: "none" }}>
            <CheckCircle2 size={16} style={{ color: C.teal }} />
            <span className="text-[13px] font-semibold" style={{ color: C.teal }}>Client approved — job moved to Scheduled</span>
          </Card>
        )}

        {job.quoteStatus === "declined" && (
          <Card className="p-4" style={{ background: C.rustSoft, border: "none" }}>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: C.rust }}>
              <XCircle size={14} /> Client declined this quote
            </div>
            <p className="text-[12px] mt-1" style={{ color: C.inkMuted }}>Revise the figures above and send again.</p>
          </Card>
        )}

        <div className="space-y-2">
          <Button variant="amber" className="w-full justify-center" disabled={cuft === 0 || saving !== null} onClick={() => handleSave("send")}>
            {saving === "send" ? "Sending…" : job.quoteStatus === "sent" || job.quoteStatus === "declined" ? "Resend quote to client" : "Send quote to client"}
          </Button>
          <Button variant="ghost" className="w-full justify-center" disabled={cuft === 0 || saving !== null} onClick={() => handleSave("draft")}>
            {saving === "draft" ? "Saving…" : "Save as draft"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Schedule / dispatch
---------------------------------------------------------------- */
function ScheduleView({ job, onUpdateJobField }) {
  const crews = ["LOA7 (D. Marsh, R. Okoye)", "LOA8 (L. Chen, S. Idris)", "LOA9 (M. Byrne, K. Adeyemi)"];
  const [window, setWindow] = useState(job.window || "");

  const handleWindowBlur = () => {
    if (window !== (job.window || "")) onUpdateJobField({ time_window: window.trim() || null });
  };

  return (
    <div>
      {job.quoteStatus !== "accepted" && (
        <div className="mb-5 px-3 py-2.5 rounded-lg text-[13px] flex items-center gap-2" style={{ background: C.amberSoft, color: C.amber }}>
          <AlertTriangle size={14} /> The client hasn't approved this quote yet — confirm approval on the Quote tab before dispatching a crew.
        </div>
      )}
      <div className="grid grid-cols-[1.6fr_1fr] gap-6">
      <Card className="p-5">
        <div className="text-[11px] font-mono font-semibold tracking-wide mb-4" style={{ color: C.inkFaint }}>ASSIGN CREW &amp; VEHICLE</div>
        <div className="space-y-3">
          {crews.map((c, i) => (
            <label key={c} className="flex items-center gap-3 p-3 rounded-lg cursor-pointer" style={{ border: `1px solid ${i === 0 ? C.navy : C.border}`, background: i === 0 ? C.navyFaint : "transparent" }}>
              <input type="radio" name="crew" defaultChecked={i === 0} className="w-4 h-4" />
              <Truck size={16} style={{ color: C.navySoft }} />
              <span className="text-sm font-medium" style={{ color: C.ink }}>{c}</span>
            </label>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-4 mt-5">
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>DATE</div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm" style={{ border: `1px solid ${C.border}` }}>
              <Calendar size={14} style={{ color: C.inkFaint }} />
              <input
                type="date"
                value={jobDateKey(job.date) || ""}
                onChange={(e) => onUpdateJobField({ job_date: e.target.value || null })}
                className="text-sm outline-none w-full bg-transparent"
                style={{ color: C.ink }}
              />
            </div>
          </div>
          <div>
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>ARRIVAL WINDOW</div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm" style={{ border: `1px solid ${C.border}` }}>
              <Clock size={14} style={{ color: C.inkFaint }} />
              <input
                value={window}
                onChange={(e) => setWindow(e.target.value)}
                onBlur={handleWindowBlur}
                placeholder="e.g. 08:00 – 13:00"
                className="text-sm outline-none w-full bg-transparent"
                style={{ color: C.ink }}
              />
            </div>
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>ROUTE</div>
          <div className="text-[13px] flex items-start gap-2 mb-2" style={{ color: C.ink }}>
            <MapPin size={14} className="mt-0.5 shrink-0" style={{ color: C.amber }} /> {job.from}
          </div>
          <div className="ml-1.5 border-l-2 border-dashed h-4" style={{ borderColor: C.border }} />
          <div className="text-[13px] flex items-start gap-2" style={{ color: C.ink }}>
            <MapPin size={14} className="mt-0.5 shrink-0" style={{ color: C.teal }} /> {job.to}
          </div>
        </Card>
        <Button variant="amber" className="w-full justify-center">Confirm schedule</Button>
        <Button variant="ghost" className="w-full justify-center">Notify client</Button>
      </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Live job tracker (mirrors the crew app's 9-step lifecycle)
---------------------------------------------------------------- */
function JobTrackerView({ job }) {
  const events = job.events || CREW_STEPS.map((s, i) => ({ step: i, time: null, who: null, status: i === 0 ? "current" : "pending" }));

  return (
    <div className="grid grid-cols-[1.6fr_1fr] gap-6">
      <Card className="p-5">
        <div className="flex items-center justify-between mb-5">
          <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>CREW PROGRESS — LIVE</div>
          <span className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: C.amber }}>
            <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: C.amber }} /> Updating in real time
          </span>
        </div>
        <div className="space-y-0">
          {CREW_STEPS.map((s, i) => {
            const ev = events.find((e) => e.step === i) || {};
            const done = ev.status === "done";
            const current = ev.status === "current";
            return (
              <div key={s.label} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                    style={{
                      background: done ? C.teal : current ? C.amber : C.surface,
                      border: !done && !current ? `2px solid ${C.border}` : "none",
                      boxShadow: current ? `0 0 0 4px ${C.amberSoft}` : "none",
                    }}
                  >
                    <s.icon size={14} color={done || current ? "#fff" : C.inkFaint} />
                  </div>
                  {i < CREW_STEPS.length - 1 && <div className="w-0.5 flex-1 my-1" style={{ background: done ? C.teal : C.border, minHeight: 24 }} />}
                </div>
                <div className="pb-5 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: done || current ? C.ink : C.inkFaint }}>{s.label}</span>
                    {current && <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded" style={{ background: C.amberSoft, color: C.amber }}>IN PROGRESS</span>}
                  </div>
                  {ev.time && (
                    <div className="text-[12px] mt-0.5" style={{ color: C.inkMuted }}>{ev.time} · {ev.who}</div>
                  )}
                  {ev.note && (
                    <div
                      className="mt-2 text-[12px] px-2.5 py-2 rounded-lg flex items-start gap-1.5"
                      style={{ background: ev.flag ? C.rustSoft : C.surfaceSunk, color: ev.flag ? C.rust : C.inkMuted }}
                    >
                      {ev.flag && <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
                      {ev.note}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>CREW &amp; VEHICLE</div>
          <div className="text-sm font-medium mb-1" style={{ color: C.ink }}>{job.crew || "LOA7"}</div>
          <div className="text-[12px]" style={{ color: C.inkMuted }}>{job.vehicle || "18ft Luton"}</div>
        </Card>
        <Card className="p-0 overflow-hidden">
          <div className="h-40 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${C.navyFaint}, ${C.surfaceSunk})` }}>
            <div className="text-center">
              <Route size={22} className="mx-auto mb-1.5" style={{ color: C.navySoft }} />
              <div className="text-[12px] font-mono" style={{ color: C.inkMuted }}>Live GPS map view</div>
            </div>
          </div>
          <div className="p-3 text-[12px]" style={{ color: C.inkMuted }}>Last ping: 2 min ago · 0.6 mi from delivery address</div>
        </Card>
        {job.quoteTotal && (
          <Card className="p-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>PAYMENT</div>
            <div className="flex justify-between text-[13px] mb-1"><span style={{ color: C.inkMuted }}>Quote total</span><span className="font-mono" style={{ color: C.ink }}>£{job.quoteTotal.toFixed(2)}</span></div>
            <div className="flex justify-between text-[13px]"><span style={{ color: C.inkMuted }}>Deposit paid</span><span className="font-mono" style={{ color: C.teal }}>£{(job.depositPaid || 0).toFixed(2)}</span></div>
          </Card>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Invoice
---------------------------------------------------------------- */
function InvoiceView({ job }) {
  const quote = job.quoteTotal || 1180;
  const variation = 240;
  const invoiceTotal = job.invoiceTotal || quote + variation;
  const paid = job.paid || false;

  return (
    <div className="grid grid-cols-[1.6fr_1fr] gap-6">
      <Card className="p-5">
        <div className="text-[11px] font-mono font-semibold tracking-wide mb-4" style={{ color: C.inkFaint }}>INVOICE BREAKDOWN</div>
        <div className="space-y-2.5">
          <div className="flex justify-between text-sm"><span style={{ color: C.ink }}>Quote total ({job.id})</span><span className="font-mono" style={{ color: C.ink }}>£{quote.toFixed(2)}</span></div>
          <div className="flex justify-between text-sm items-start">
            <span style={{ color: C.ink }}>
              Variation — extra items on site
              <div className="text-[11px] mt-0.5" style={{ color: C.inkFaint }}>Flagged by crew at "leave pickup address" stage</div>
            </span>
            <span className="font-mono" style={{ color: C.rust }}>+£{variation.toFixed(2)}</span>
          </div>
          <div className="pt-2 flex justify-between text-base font-bold" style={{ borderTop: `1px solid ${C.border}`, color: C.ink }}>
            <span>Invoice total</span><span className="font-mono">£{invoiceTotal.toFixed(2)}</span>
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4" style={{ background: paid ? C.tealSoft : C.amberSoft, border: "none" }}>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1" style={{ color: paid ? C.teal : C.amber }}>STATUS</div>
          <div className="font-display text-xl font-bold" style={{ color: paid ? C.teal : C.amber }}>{paid ? "Paid in full" : "Awaiting balance"}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>ACCOUNTING SYNC</div>
          <div className="flex items-center gap-2 text-[13px]" style={{ color: C.ink }}>
            <CheckCircle2 size={14} style={{ color: C.teal }} /> Synced to Xero · inv. #{job.id}
          </div>
        </Card>
        <Button variant="amber" className="w-full justify-center">
          {paid ? "Mark move closed" : "Send payment link"}
        </Button>
        <Button variant="ghost" className="w-full justify-center">Download PDF</Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   JOB SHELL — stage tracker + job-nav tabs wrap every job screen
---------------------------------------------------------------- */
// Thin adapter so ClientInteractions — built to take clientId/clientEmail —
// slots into JobShell's generic <Screen job .../> call the same way every
// other tab does, scoped to this one job via jobId.
function JobCommunications({ job, client, idToken, currentUserEmail }) {
  return (
    <ClientInteractions
      clientId={client.id}
      clientEmail={client.email}
      idToken={idToken}
      currentUserEmail={currentUserEmail}
      jobId={job.id}
    />
  );
}

function JobShell({ client, job, screen, setScreen, onAddInventoryItem, onUpdateInventoryItem, onDeleteInventoryItem, onUpdateJobField, onAddJobPhotos, onSaveQuote, onRecordQuoteDecision, idToken, currentUserEmail }) {
  const screens = { survey: SurveyView, quote: QuoteView, schedule: ScheduleView, tracker: JobTrackerView, invoice: InvoiceView, comms: JobCommunications };
  const Screen = screens[screen];
  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="font-mono text-[13px] font-semibold px-2 py-0.5 rounded" style={{ background: C.navyFaint, color: C.navySoft }}>{job.id}</span>
            <h1 className="font-display text-xl font-bold" style={{ color: C.ink }}>{job.title}</h1>
          </div>
          <div className="text-[13px]" style={{ color: C.inkMuted }}>{client.name} · {job.from} → {job.to}</div>
        </div>
        <StageBadge stage={job.stage} />
      </div>

      <Card className="p-5 mb-6">
        <StageTracker current={job.stage} />
      </Card>

      <div className="mb-5">
        <JobNav active={screen} onSelect={setScreen} />
      </div>

      <Screen
        job={job}
        client={client}
        idToken={idToken}
        currentUserEmail={currentUserEmail}
        setScreen={setScreen}
        onAddInventoryItem={onAddInventoryItem}
        onUpdateInventoryItem={onUpdateInventoryItem}
        onDeleteInventoryItem={onDeleteInventoryItem}
        onUpdateJobField={onUpdateJobField}
        onAddJobPhotos={onAddJobPhotos}
        onSaveQuote={onSaveQuote}
        onRecordQuoteDecision={onRecordQuoteDecision}
      />
    </div>
  );
}

/* ---------------------------------------------------------------
   SURVEYOR MODE
   A separate, deliberately narrow flow for the "surveyor" role — capture
   a client + start a survey in one step, then work room-by-room with the
   AI scanner, without any of the CRM chrome (financials, quote/schedule
   screens, other clients) a surveyor doesn't need and shouldn't see.
   Built mobile-first since this runs on a phone/tablet in a customer's
   home, unlike the rest of the app (JobShell etc.) which assumes a
   desktop office screen.
---------------------------------------------------------------- */
// One calendar day's label, from an ISO-ish timestamp — used both as the
// section header text when grouping by date and as the key jobs are
// bucketed under, so a job with no updatedAt at all still lands somewhere
// visible instead of silently vanishing from a date-grouped view.
function dayLabel(iso) {
  if (!iso) return "No activity date";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No activity date";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function SurveyorHomeView({ clients, onOpenSurvey, onNewSurvey }) {
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("recent"); // "recent" | "name" | "date"

  const jobs = useMemo(
    () =>
      clients.flatMap((c) =>
        c.jobs.map((j) => ({ ...j, clientId: c.id, clientName: c.name, clientAddress: c.billingAddress || "" }))
      ),
    [clients]
  );

  // Name and the address entered when the survey was started (see
  // createSurveyorSurvey — it's stored as the client's billing address),
  // not the job id — Adam knows a survey by who and where, not by JL-####.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter(
      (j) => j.clientName.toLowerCase().includes(q) || j.clientAddress.toLowerCase().includes(q)
    );
  }, [jobs, query]);

  const sorted = useMemo(() => {
    const arr = [...filtered];
    if (sortBy === "name") {
      arr.sort((a, b) => a.clientName.localeCompare(b.clientName));
    } else {
      // "recent" and "date" share the same underlying order — most
      // recently touched first — "date" just additionally buckets that
      // same order into day sections so a growing list stays scannable.
      arr.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    }
    return arr;
  }, [filtered, sortBy]);

  // Grouped by the day the survey was last touched (updatedAt) rather than
  // job_date/date — surveyor-created surveys never get a scheduled job
  // date (see createSurveyorSurvey), so grouping on that would dump nearly
  // everything into one "no date" bucket. updatedAt is the one timestamp
  // every job reliably has, and for a survey that's usually the day it was
  // actually done anyway.
  const dateGroups = useMemo(() => {
    if (sortBy !== "date") return null;
    const map = new Map();
    for (const j of sorted) {
      const key = dayLabel(j.updatedAt);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(j);
    }
    return [...map.entries()];
  }, [sorted, sortBy]);

  const scrollToDate = (label) => {
    document.getElementById(`survey-date-${label}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Surveys</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {filtered.length === jobs.length
              ? `${jobs.length} survey${jobs.length === 1 ? "" : "s"} in the system`
              : `${filtered.length} of ${jobs.length} surveys`}
          </p>
        </div>
        <Button variant="amber" icon={Camera} onClick={onNewSurvey}>New survey</Button>
      </div>

      {jobs.length > 0 && (
        <>
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg mb-3" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
            <Search size={15} style={{ color: C.inkFaint }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or address…"
              className="text-sm outline-none w-full bg-transparent"
              style={{ color: C.ink }}
            />
          </div>

          <div className="flex items-center gap-2 mb-4 flex-wrap">
            <div className="inline-flex rounded-lg p-0.5" style={{ background: C.surfaceSunk }}>
              {[
                { value: "recent", label: "Recent" },
                { value: "name", label: "Name" },
                { value: "date", label: "By date" },
              ].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setSortBy(opt.value)}
                  className="px-2.5 py-1 rounded-md text-[12px] font-semibold"
                  style={{
                    background: sortBy === opt.value ? C.surface : "transparent",
                    color: sortBy === opt.value ? C.ink : C.inkFaint,
                    boxShadow: sortBy === opt.value ? "0 1px 2px rgba(23,27,35,0.08)" : "none",
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Jump chips — only meaningful once the list is actually
               grouped into days below; lets Adam hop straight to a day
               instead of scrolling a growing list to find it. */}
            {dateGroups && dateGroups.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                {dateGroups.map(([label]) => (
                  <button
                    key={label}
                    onClick={() => scrollToDate(label)}
                    className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-mono font-semibold whitespace-nowrap"
                    style={{ background: C.navyFaint, color: C.navySoft }}
                  >
                    {label === "No activity date" ? "No date" : label.split(" ").slice(0, 3).join(" ")}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {jobs.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm" style={{ color: C.inkFaint }}>No surveys yet — start your first one.</p>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm" style={{ color: C.inkFaint }}>No surveys match "{query}".</p>
        </Card>
      ) : dateGroups ? (
        <div className="space-y-5">
          {dateGroups.map(([label, groupJobs]) => (
            <div key={label} id={`survey-date-${label}`}>
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>
                {label.toUpperCase()} · {groupJobs.length}
              </div>
              <div className="space-y-2">
                {groupJobs.map((j) => (
                  <SurveyListCard key={j.id} job={j} onClick={() => onOpenSurvey(j.clientId, j.id)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map((j) => (
            <SurveyListCard key={j.id} job={j} onClick={() => onOpenSurvey(j.clientId, j.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function SurveyListCard({ job: j, onClick }) {
  return (
    <Card className="p-4 flex items-center justify-between gap-3" onClick={onClick}>
      <div className="min-w-0">
        <div className="font-semibold text-sm truncate" style={{ color: C.ink }}>{j.clientName}</div>
        <div className="text-[12px] mt-0.5 flex items-center gap-2 flex-wrap" style={{ color: C.inkFaint }}>
          <span className="font-mono">{j.id}</span>
          {j.clientAddress && <span className="truncate">{j.clientAddress}</span>}
        </div>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <StageBadge stage={j.stage} size="sm" />
        <ChevronRight size={16} style={{ color: C.inkFaint }} />
      </div>
    </Card>
  );
}

function SurveyorNewClientView({ onCancel, onCreate }) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      await onCreate(form);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-md mx-auto">
      <h1 className="font-display text-2xl font-bold mb-1" style={{ color: C.ink }}>New survey</h1>
      <p className="text-sm mb-6" style={{ color: C.inkMuted }}>
        Basic details to get started — anything else can be filled in back at the office.
      </p>
      {error && (
        <div className="mb-4 px-3 py-2.5 rounded-lg text-[13px] flex items-center gap-2" style={{ background: C.rustSoft, color: C.rust }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="CLIENT NAME" value={form.name} onChange={set("name")} placeholder="Jane Smith" icon={User} />
        <Field label="PHONE" value={form.phone} onChange={set("phone")} placeholder="07…" icon={Phone} />
        <Field label="EMAIL" value={form.email} onChange={set("email")} placeholder="jane@example.com" icon={Mail} />
        <Field label="ADDRESS BEING SURVEYED" value={form.address} onChange={set("address")} placeholder="12 Example Street, Town, Postcode" icon={MapPin} />
        <div className="flex items-center gap-3 pt-2">
          <Button variant="amber" disabled={!form.name.trim() || saving}>{saving ? "Starting…" : "Start survey"}</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}

// Room-by-room survey editor. Every room's panel stays mounted at once
// (just hidden with display:none for whichever isn't the active tab)
// rather than the more typical unmount-on-switch tab pattern — an
// AiRoomScanner mid-scan for one room must keep running to completion
// even if the surveyor switches to another room or adds a new one while
// waiting, instead of having its result silently dropped.
function SurveyorSurveyView({ client, job, idToken, onAddInventoryItem, onUpdateInventoryItem, onDeleteInventoryItem, onAddJobPhotos, onFinish }) {
  const inventory = job.inventory || [];
  const [pendingRooms, setPendingRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [addingRoom, setAddingRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [addingItemRoom, setAddingItemRoom] = useState(null);
  const [groupByPhoto, setGroupByPhoto] = useState(false);
  const [copyMode, setCopyMode] = useState(false);
  const legacyPhotoLightbox = usePhotoLightbox();
  const copiedToMoveman = inventory.filter((i) => i.copied_to_moveman);

  // Also pulls rooms from job.photos, not just inventory — see the same
  // comment in SurveyView.
  const roomNames = [...new Set([...pendingRooms, ...inventory.map((i) => i.room), ...(job.photos || []).map((p) => p.room)])];
  // Derived rather than synced via effect: falls back to the first room
  // whenever the explicitly-selected one doesn't (yet, or any more) exist
  // — covers both "just created the very first room" and "resumed a
  // survey that already has rooms" without a mount-order race.
  const activeRoomResolved = activeRoom && roomNames.includes(activeRoom) ? activeRoom : roomNames[0] || null;
  const total = inventory.reduce((sum, i) => sum + i.cubic_ft * i.qty, 0);

  const handleAddRoom = (e) => {
    e.preventDefault();
    const name = newRoomName.trim();
    if (!name || roomNames.includes(name)) return;
    setPendingRooms((r) => [...r, name]);
    setActiveRoom(name);
    setNewRoomName("");
    setAddingRoom(false);
  };

  const handleAddItem = async (room, itemName, qty, cuft, packingCategory) => {
    await onAddInventoryItem(room, itemName, qty, cuft, packingCategory);
    setAddingItemRoom(null);
  };

  // Same shape AiRoomScanner hands every caller — added one at a time
  // through the normal onAddInventoryItem, so an AI-detected row and a
  // hand-typed one are identical once they land in the inventory.
  const handleAiItemsAccepted = async (room, items) => {
    for (const item of items) {
      await onAddInventoryItem(room, item.name, item.qty, item.cuft, item.packing_category, null, item.photoUrls);
    }
  };

  return (
    <div className="pb-10 md:flex md:gap-6 md:items-start md:max-w-4xl md:mx-auto">
    <div className="max-w-2xl mx-auto md:mx-0 md:flex-1 md:min-w-0">
      <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
        <div className="min-w-0">
          <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>SURVEY — {job.id}</div>
          <h1 className="font-display text-xl font-bold truncate" style={{ color: C.ink }}>{client.name}</h1>
          {client.billingAddress && <div className="text-[13px] mt-0.5" style={{ color: C.inkMuted }}>{client.billingAddress}</div>}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: C.inkFaint }}>VOLUME</div>
          <div className="font-display text-2xl font-bold" style={{ color: C.navy }}>
            {total.toLocaleString()} <span className="text-sm font-normal" style={{ color: C.inkMuted }}>cu ft</span>
          </div>
        </div>
      </div>

      {/* Photos attached before rooms had photos of their own (job.photoUrls
         — see normalizeJob) have no room to show up under below. Surfaced
         here instead of silently dropped, since this screen never showed
         photos at all before job_photos existed — losing sight of them
         entirely would be worse than an unsorted pile up top. */}
      {job.photoUrls && job.photoUrls.length > 0 && (
        <Card className="p-4 mb-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>
            OTHER PHOTOS ON THIS JOB
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {job.photoUrls.map((url, i) => (
              <button
                key={url}
                onClick={() => legacyPhotoLightbox.open(i)}
                className="w-14 h-14 rounded-md overflow-hidden block shrink-0"
                style={{ background: C.navyFaint, border: `1px solid ${C.border}` }}
                title="Open photo"
              >
                <img src={url} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
          {legacyPhotoLightbox.index !== null && (
            <PhotoLightbox
              urls={job.photoUrls}
              index={legacyPhotoLightbox.index}
              onClose={legacyPhotoLightbox.close}
              onNavigate={legacyPhotoLightbox.navigate}
            />
          )}
        </Card>
      )}

      {/* Room tabs — horizontally scrollable so this stays usable at
         phone width with many rooms, touch-sized targets throughout. */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 mb-4 -mx-1 px-1" style={{ WebkitOverflowScrolling: "touch" }}>
        {roomNames.map((room) => {
          const roomTotal = inventory.filter((i) => i.room === room).reduce((sum, i) => sum + i.cubic_ft * i.qty, 0);
          const isActive = room === activeRoomResolved;
          return (
            <button
              key={room}
              onClick={() => setActiveRoom(room)}
              className="shrink-0 rounded-full px-4 py-2.5 text-[13px] font-semibold whitespace-nowrap"
              style={{
                background: isActive ? C.navy : C.surface,
                color: isActive ? "#fff" : C.ink,
                border: `1px solid ${isActive ? C.navy : C.border}`,
              }}
            >
              {room}
              {roomTotal > 0 ? ` · ${roomTotal.toLocaleString()}ft³` : ""}
            </button>
          );
        })}
        {addingRoom ? (
          <form onSubmit={handleAddRoom} className="flex items-center gap-1.5 shrink-0">
            <input
              autoFocus
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              onBlur={() => { if (!newRoomName.trim()) setAddingRoom(false); }}
              placeholder="Room name"
              className="text-[13px] rounded-full px-3.5 py-2.5 outline-none"
              style={{ border: `1px solid ${C.border}`, color: C.ink, width: 130 }}
            />
            <button type="submit" className="text-[12px] font-semibold shrink-0 px-1" style={{ color: C.navy }}>Add</button>
          </form>
        ) : (
          <button
            onClick={() => setAddingRoom(true)}
            className="shrink-0 flex items-center gap-1 rounded-full px-4 py-2.5 text-[13px] font-semibold whitespace-nowrap"
            style={{ border: `1px dashed ${C.borderStrong}`, color: C.navySoft }}
          >
            <Plus size={14} /> Add room
          </button>
        )}
      </div>

      {roomNames.length === 0 && (
        <Card className="p-8 text-center">
          <p className="text-sm" style={{ color: C.inkFaint }}>Add a room above to start the survey.</p>
        </Card>
      )}

      {roomNames.length > 0 && (
        <div className="mb-3 flex items-center gap-2 flex-wrap">
          <ItemsByPhotoToggle groupByPhoto={groupByPhoto} onChange={setGroupByPhoto} />
          <MoveManModeToggle copyMode={copyMode} onChange={setCopyMode} copiedCount={copiedToMoveman.length} />
        </div>
      )}

      {roomNames.map((room) => {
        const items = inventory.filter((i) => i.room === room);
        const roomPhotos = (job.photos || []).filter((p) => p.room === room);
        return (
          <div key={room} style={{ display: room === activeRoomResolved ? "block" : "none" }}>
            <Card className="p-4 mb-4">
              {items.length > 0 ? (
                <div className="mb-1">
                  <RoomItemsList
                    items={items}
                    roomPhotos={roomPhotos}
                    groupByPhoto={groupByPhoto}
                    onUpdate={onUpdateInventoryItem}
                    onDelete={onDeleteInventoryItem}
                    copyMode={copyMode}
                  />
                </div>
              ) : (
                <p className="text-[13px] mb-1" style={{ color: C.inkFaint }}>No items yet — scan the room or add one by hand.</p>
              )}
              {addingItemRoom === room ? (
                <AddItemForm onAdd={(name, qty, cuft, packingCategory) => handleAddItem(room, name, qty, cuft, packingCategory)} onCancel={() => setAddingItemRoom(null)} />
              ) : (
                <button
                  onClick={() => setAddingItemRoom(room)}
                  className="flex items-center gap-1 text-[12px] font-semibold mt-3"
                  style={{ color: C.navySoft }}
                >
                  <Plus size={12} /> Add item by hand
                </button>
              )}
              {!groupByPhoto && <RoomPhotoStrip photos={roomPhotos} />}
              <AiRoomScanner
                room={room}
                jobId={job.id}
                idToken={idToken}
                onItemsAccepted={(accepted) => handleAiItemsAccepted(room, accepted)}
                onPhotoAdded={(urls) => onAddJobPhotos(room, urls)}
              />
            </Card>
          </div>
        );
      })}

      <Button variant="amber" onClick={onFinish}>Finish survey</Button>
    </div>
    {copyMode && (
      <MoveManPanel
        items={copiedToMoveman}
        onDrop={(itemId) => onUpdateInventoryItem(itemId, { copiedToMoveman: true })}
        onRemove={(itemId) => onUpdateInventoryItem(itemId, { copiedToMoveman: false })}
      />
    )}
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Enquiries
   Public-site "Get a quote" submissions (infra/db/schema.sql `leads`
   table, written by the unauthenticated POST /public/enquiries route).
   Read/write here goes through GET/PATCH /leads, which — unlike that
   public route — do require office sign-in like every other office
   screen; there's just no admin-only restriction on top of that, since
   any office user should be able to see and work enquiries.
---------------------------------------------------------------- */
const LEAD_STATUSES = ["new", "contacted", "converted", "discarded"];

function LeadStatusBadge({ status }) {
  const styles = {
    new: { bg: C.navyFaint, fg: C.navy },
    contacted: { bg: C.amberSoft, fg: C.amber },
    converted: { bg: C.tealSoft, fg: C.teal },
    discarded: { bg: C.surfaceSunk, fg: C.inkFaint },
  };
  const s = styles[status] || styles.new;
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono tracking-wide"
      style={{ background: s.bg, color: s.fg }}
    >
      {status.toUpperCase()}
    </span>
  );
}

function yesNoLabel(v) {
  if (v === true) return "Yes";
  if (v === false) return "No";
  return "—";
}

function EnquiryDetailRow({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4 py-1 text-[13px]">
      <span style={{ color: C.inkFaint }}>{label}</span>
      <span style={{ color: C.ink }} className="text-right">{value}</span>
    </div>
  );
}

function EnquiryDetail({ lead, onConvert, converting, onOpenClient, onDelete, deleting }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const pickup = [lead.pickup_address1, lead.pickup_address2, lead.pickup_postcode].filter(Boolean).join(", ");
  const delivery = [lead.delivery_address1, lead.delivery_address2, lead.delivery_postcode].filter(Boolean).join(", ");
  return (
    <div className="px-5 pb-5 pt-1">
      <div className="grid grid-cols-3 gap-6">
        <div>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>PICKUP</div>
          <EnquiryDetailRow label="Address" value={pickup} />
          <EnquiryDetailRow label="Property" value={lead.pickup_property_type} />
          <EnquiryDetailRow label="Bedrooms" value={lead.pickup_bedrooms} />
          <EnquiryDetailRow label="Access" value={lead.pickup_access} />
          <EnquiryDetailRow label="Parking" value={lead.pickup_parking} />
        </div>
        <div>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>DELIVERY</div>
          <EnquiryDetailRow label="Address" value={delivery} />
          <EnquiryDetailRow label="Property" value={lead.delivery_property_type} />
          <EnquiryDetailRow label="Access" value={lead.delivery_access} />
          <EnquiryDetailRow label="Parking" value={lead.delivery_parking} />
          <EnquiryDetailRow label="Delivery date" value={lead.delivery_date} />
        </div>
        <div>
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>PREFERENCES</div>
          <EnquiryDetailRow label="Packing service" value={yesNoLabel(lead.packing_service)} />
          <EnquiryDetailRow label="Packing materials" value={yesNoLabel(lead.packing_materials)} />
          <EnquiryDetailRow label="Dismantle/reassembly" value={yesNoLabel(lead.dismantle_reassembly)} />
          <EnquiryDetailRow label="Survey type" value={lead.survey_type} />
          <EnquiryDetailRow label="Heard via" value={lead.enquiry_source} />
        </div>
      </div>
      {lead.notes && (
        <div className="mt-3">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>NOTES</div>
          <p className="text-[13px]" style={{ color: C.ink }}>{lead.notes}</p>
        </div>
      )}
      {lead.photo_urls && lead.photo_urls.length > 0 && (
        <div className="mt-3">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>PHOTOS FROM ENQUIRY</div>
          <div className="grid grid-cols-6 gap-2" style={{ maxWidth: 480 }}>
            {lead.photo_urls.map((url, i) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" className="aspect-square rounded-lg overflow-hidden block" style={{ background: C.navyFaint }} title="Open full size">
                <img src={url} alt={`Enquiry photo ${i + 1}`} className="w-full h-full object-cover" />
              </a>
            ))}
          </div>
        </div>
      )}
      {confirmingDelete && (
        <div className="mt-4 p-3 rounded-lg" style={{ background: C.rustSoft }}>
          <div className="flex items-center gap-2 text-[13px] font-semibold mb-1" style={{ color: C.rust }}>
            <AlertTriangle size={14} /> Delete this enquiry?
          </div>
          <p className="text-[12px] mb-3" style={{ color: C.inkMuted }}>
            This permanently deletes the enquiry record. It doesn't touch any client or job it's already been converted to — only the enquiry itself.
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setConfirmingDelete(false)} disabled={deleting}>Cancel</Button>
            <Button variant="danger" icon={Trash2} onClick={() => onDelete(lead.id)} disabled={deleting}>
              {deleting ? "Deleting…" : "Delete enquiry"}
            </Button>
          </div>
        </div>
      )}
      <div className="mt-5 pt-4 flex items-center gap-2" style={{ borderTop: `1px solid ${C.border}` }}>
        {lead.converted_client_id ? (
          <Button variant="ghost" icon={Building2} onClick={() => onOpenClient(lead.converted_client_id)}>
            View client &amp; job
          </Button>
        ) : (
          <Button variant="amber" icon={Users} disabled={converting} onClick={() => onConvert(lead.id)}>
            {converting ? "Converting…" : "Convert to client & start survey"}
          </Button>
        )}
        {!confirmingDelete && (
          <Button variant="ghost" icon={Trash2} onClick={() => setConfirmingDelete(true)}>Delete enquiry</Button>
        )}
      </div>
    </div>
  );
}

function EnquiriesView({ idToken, onConvert, onOpenClient }) {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [convertingId, setConvertingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const handleConvert = async (leadId) => {
    setConvertingId(leadId);
    // onConvert (App's convertLead) reports failures via the app-wide
    // apiError banner rather than throwing — same pattern as every other
    // mutation in this app — so there's nothing to catch here. On success
    // it navigates away and this component unmounts; on failure this just
    // re-enables the button.
    await onConvert(leadId);
    setConvertingId(null);
  };

  const handleDelete = async (leadId) => {
    setDeletingId(leadId);
    setError("");
    try {
      await api.deleteLead(idToken, leadId);
      setLeads((ls) => ls.filter((l) => l.id !== leadId));
      setExpanded((cur) => (cur === leadId ? null : cur));
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  };

  const load = () => {
    setLoading(true);
    setError("");
    api
      .listLeads(idToken)
      .then(setLeads)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStatusChange = async (leadId, status) => {
    setBusyId(leadId);
    setError("");
    try {
      await api.updateLead(idToken, leadId, { status });
      setLeads((ls) => ls.map((l) => (l.id === leadId ? { ...l, status } : l)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const newCount = leads.filter((l) => l.status === "new").length;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Enquiries</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {loading ? "Loading…" : `${leads.length} total · ${newCount} new from the public site`}
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-4 px-3 py-2.5 rounded-lg text-[13px] flex items-center gap-2" style={{ background: C.rustSoft, color: C.rust }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      <Card>
        <div
          className="grid grid-cols-[1.6fr_1.6fr_1.4fr_1fr_1fr_auto] gap-4 px-5 py-3 text-[11px] font-mono font-semibold tracking-wide"
          style={{ color: C.inkFaint, borderBottom: `1px solid ${C.border}` }}
        >
          <div>NAME</div>
          <div>CONTACT</div>
          <div>SERVICE</div>
          <div>MOVE DATE</div>
          <div>STATUS</div>
          <div />
        </div>
        {leads.map((l) => {
          const isOpen = expanded === l.id;
          const name = [l.title, l.first_name, l.surname].filter(Boolean).join(" ") || "—";
          return (
            <div key={l.id} style={{ borderBottom: `1px solid ${C.border}` }}>
              <div
                onClick={() => setExpanded(isOpen ? null : l.id)}
                className="grid grid-cols-[1.6fr_1.6fr_1.4fr_1fr_1fr_auto] gap-4 px-5 py-4 items-center cursor-pointer hover:bg-[#FAFBFC]"
                style={{ opacity: busyId === l.id ? 0.5 : 1 }}
              >
                <div className="text-sm font-medium flex items-center gap-1.5" style={{ color: C.ink }}>
                  {name}
                  {l.photo_urls && l.photo_urls.length > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold px-1 py-0.5 rounded" style={{ background: C.navyFaint, color: C.navySoft }} title={`${l.photo_urls.length} photos attached`}>
                      <Camera size={10} /> {l.photo_urls.length}
                    </span>
                  )}
                </div>
                <div className="text-[13px]" style={{ color: C.inkMuted }}>
                  {l.email && <div>{l.email}</div>}
                  {l.phone && <div>{l.phone}</div>}
                </div>
                <div className="text-[13px]" style={{ color: C.inkMuted }}>{l.service_type || "—"}</div>
                <div className="text-[13px]" style={{ color: C.inkMuted }}>{l.moving_date || "—"}</div>
                <div onClick={(e) => e.stopPropagation()}>
                  <select
                    value={l.status}
                    disabled={busyId === l.id}
                    onChange={(e) => handleStatusChange(l.id, e.target.value)}
                    className="text-[12px] rounded-md px-1.5 py-1 outline-none capitalize"
                    style={{ border: `1px solid ${C.border}`, color: C.ink, background: C.surface }}
                  >
                    {LEAD_STATUSES.map((s) => (
                      <option key={s} value={s} className="capitalize">{s}</option>
                    ))}
                  </select>
                </div>
                <ChevronDown
                  size={15}
                  style={{ color: C.inkFaint, transform: isOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}
                />
              </div>
              {isOpen && (
                <EnquiryDetail
                  lead={l}
                  onConvert={handleConvert}
                  converting={convertingId === l.id}
                  onOpenClient={onOpenClient}
                  onDelete={handleDelete}
                  deleting={deletingId === l.id}
                />
              )}
            </div>
          );
        })}
        {!loading && leads.length === 0 && (
          <div className="px-5 py-10 text-center text-sm" style={{ color: C.inkFaint }}>No enquiries yet.</div>
        )}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Diary — month calendar, jobs plotted by job_date. Reads/writes
   the same `clients` state as everywhere else (job_date is already
   fetched in the lightweight job list, and reassigning it is just a
   normal PATCH /jobs/{id} — see the App-level assignJobDate). No new
   backend surface needed for this screen at all.

   "Availability" here is a simple stand-in, not real per-crew
   scheduling: a fixed daily capacity matching the 3 vans in
   ScheduleView (LOA7 / LOA8 / LOA9). Good enough to see
   which days are wide open vs full at a glance; real crew-by-crew
   booking would need its own data (who's actually rostered which
   day) that doesn't exist yet.
---------------------------------------------------------------- */
const DIARY_DAILY_CAPACITY = 3;
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function dateKeyLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function jobDateKey(value) {
  const m = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function monthGrid(cursor) {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const startWeekday = (firstOfMonth.getDay() + 6) % 7; // 0 = Monday
  const gridStart = new Date(year, month, 1 - startWeekday);
  const days = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    days.push(d);
  }
  // Trim a trailing all-next-month week — most months only need 5 rows.
  const lastRowStart = 35;
  const lastRowAllNextMonth = days.slice(lastRowStart).every((d) => d.getMonth() !== month);
  return lastRowAllNextMonth ? days.slice(0, 35) : days;
}

// Sentinel drop-target key for the Unscheduled panel — distinct from any
// real date key (dateKeyLocal always produces YYYY-MM-DD) so the same
// dragOverKey state can highlight either a day cell or that panel.
const UNSCHEDULED_DROP_KEY = "__unscheduled__";

// cursor/onCursorChange are owned by the root App component rather than
// local state here — the Diary unmounts every time you open a job from it
// (route.view flips to "job") and remounts on the way back, so local state
// would silently reset to the current month each time. Lifting it keeps
// whichever month you were looking at intact across that round trip.
function CalendarView({ clients, onAssignJobDate, onOpenJob, cursor, onCursorChange }) {
  const today = new Date();
  const [armedJobId, setArmedJobId] = useState(null);
  const [draggingJobId, setDraggingJobId] = useState(null);
  const [dragOverKey, setDragOverKey] = useState(null);
  const [justDroppedJobId, setJustDroppedJobId] = useState(null);

  const allJobs = useMemo(
    () => clients.flatMap((c) => c.jobs.map((j) => ({ ...j, clientName: c.name, clientId: c.id }))).filter((j) => j.stage < 6),
    [clients]
  );
  const jobsByDate = useMemo(() => {
    const map = {};
    for (const j of allJobs) {
      const key = jobDateKey(j.date);
      if (!key) continue;
      (map[key] = map[key] || []).push(j);
    }
    return map;
  }, [allJobs]);
  const unscheduledJobs = useMemo(() => allJobs.filter((j) => !jobDateKey(j.date)), [allJobs]);
  const armedJob = allJobs.find((j) => j.id === armedJobId) || null;

  const days = useMemo(() => monthGrid(cursor), [cursor]);
  const todayKey = dateKeyLocal(today);
  const monthLabel = cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  const goToMonth = (delta) => onCursorChange((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));

  const handleDayClick = (key) => {
    if (!armedJobId) return;
    onAssignJobDate(armedJobId, key);
    setArmedJobId(null);
  };

  const toggleArm = (jobId, e) => {
    e.stopPropagation();
    setArmedJobId((cur) => (cur === jobId ? null : jobId));
  };

  const unschedule = (jobId, e) => {
    e.stopPropagation();
    onAssignJobDate(jobId, null);
    if (armedJobId === jobId) setArmedJobId(null);
  };

  const flashDropped = (jobId) => {
    setJustDroppedJobId(jobId);
    setTimeout(() => setJustDroppedJobId((cur) => (cur === jobId ? null : cur)), 400);
  };

  const handleDragStart = (jobId) => (e) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", jobId);
    setArmedJobId(null);
    setDraggingJobId(jobId);
  };

  const handleDragEnd = () => {
    setDraggingJobId(null);
    setDragOverKey(null);
  };

  const handleDragEnterTarget = (key) => (e) => {
    e.preventDefault();
    setDragOverKey(key);
  };

  const handleDragOverTarget = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDragLeaveTarget = (key) => (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragOverKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleDropOnDay = (key) => (e) => {
    e.preventDefault();
    const jobId = e.dataTransfer.getData("text/plain") || draggingJobId;
    if (jobId) {
      onAssignJobDate(jobId, key);
      flashDropped(jobId);
    }
    setDraggingJobId(null);
    setDragOverKey(null);
  };

  const handleDropUnscheduled = (e) => {
    e.preventDefault();
    const jobId = e.dataTransfer.getData("text/plain") || draggingJobId;
    if (jobId) {
      onAssignJobDate(jobId, null);
      flashDropped(jobId);
    }
    setDraggingJobId(null);
    setDragOverKey(null);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Diary</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {armedJob ? `Click a day to schedule "${armedJob.title}"` : "Drag a job onto a day to schedule it — or click one, then click a day."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => goToMonth(-1)} className="p-1.5 rounded-lg" style={{ border: `1px solid ${C.border}` }}>
            <ChevronLeft size={16} style={{ color: C.inkMuted }} />
          </button>
          <span className="text-sm font-semibold w-36 text-center" style={{ color: C.ink }}>{monthLabel}</span>
          <button onClick={() => goToMonth(1)} className="p-1.5 rounded-lg" style={{ border: `1px solid ${C.border}` }}>
            <ChevronRight size={16} style={{ color: C.inkMuted }} />
          </button>
          <Button variant="ghost" onClick={() => onCursorChange(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</Button>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_280px] gap-6">
        <div>
          <div className="grid grid-cols-7 gap-2 mb-2">
            {WEEKDAY_LABELS.map((w) => (
              <div key={w} className="text-[11px] font-mono font-semibold tracking-wide text-center" style={{ color: C.inkFaint }}>{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {days.map((d) => {
              const key = dateKeyLocal(d);
              const inMonth = d.getMonth() === cursor.getMonth();
              const isToday = key === todayKey;
              const dayJobs = jobsByDate[key] || [];
              const full = dayJobs.length >= DIARY_DAILY_CAPACITY;
              const isDragOver = dragOverKey === key;
              return (
                <div
                  key={key}
                  onClick={() => handleDayClick(key)}
                  onDragEnter={handleDragEnterTarget(key)}
                  onDragOver={handleDragOverTarget}
                  onDragLeave={handleDragLeaveTarget(key)}
                  onDrop={handleDropOnDay(key)}
                  className="rounded-lg p-2 flex flex-col gap-1 transition-all duration-150"
                  style={{
                    minHeight: 96,
                    background: isDragOver ? C.amberSoft : inMonth ? C.surface : C.surfaceSunk,
                    border: `1px solid ${isDragOver ? C.amber : isToday ? C.navy : C.border}`,
                    boxShadow: isDragOver ? `0 0 0 3px ${C.amberSoft}` : "none",
                    transform: isDragOver ? "scale(1.03)" : "scale(1)",
                    cursor: armedJobId ? "pointer" : "default",
                    opacity: inMonth ? 1 : 0.55,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-mono font-semibold" style={{ color: isToday ? C.navy : C.inkMuted }}>{d.getDate()}</span>
                    {dayJobs.length > 0 && (
                      <span
                        className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded-full"
                        style={{ background: full ? C.rustSoft : C.tealSoft, color: full ? C.rust : C.teal }}
                      >
                        {full ? "FULL" : `${DIARY_DAILY_CAPACITY - dayJobs.length} OPEN`}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {dayJobs.map((j) => (
                      <div
                        key={j.id}
                        draggable
                        onDragStart={handleDragStart(j.id)}
                        onDragEnd={handleDragEnd}
                        onClick={(e) => { e.stopPropagation(); onOpenJob(j.clientId, j); }}
                        className={`text-[10.5px] px-1.5 py-1 rounded flex items-center justify-between gap-1 group transition-all duration-150 ${justDroppedJobId === j.id ? "diary-drop-pulse" : ""}`}
                        style={{
                          background: armedJobId === j.id ? C.amberSoft : C.navyFaint,
                          color: armedJobId === j.id ? C.amber : C.navySoft,
                          opacity: draggingJobId === j.id ? 0.35 : 1,
                          cursor: draggingJobId === j.id ? "grabbing" : "grab",
                        }}
                        title={`${j.clientName} — ${j.title}`}
                      >
                        <span className="truncate font-medium">{j.clientName}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={(e) => toggleArm(j.id, e)} className="hover:opacity-70" title="Move to another day">
                            <Route size={10} />
                          </button>
                          <button onClick={(e) => unschedule(j.id, e)} className="hover:opacity-70" title="Remove from diary">
                            <X size={10} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <Card className="p-4 mb-4">
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-2" style={{ color: C.inkFaint }}>AVAILABILITY</div>
            <div className="space-y-1.5 text-[12px]" style={{ color: C.inkMuted }}>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: C.tealSoft, border: `1px solid ${C.teal}` }} /> Open — room to book</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: C.rustSoft, border: `1px solid ${C.rust}` }} /> Full — {DIARY_DAILY_CAPACITY} jobs booked</div>
            </div>
          </Card>

          <Card
            className="p-4 transition-all duration-150"
            style={{
              background: dragOverKey === UNSCHEDULED_DROP_KEY ? C.amberSoft : C.surface,
              border: `1px solid ${dragOverKey === UNSCHEDULED_DROP_KEY ? C.amber : C.border}`,
              boxShadow: dragOverKey === UNSCHEDULED_DROP_KEY ? `0 0 0 3px ${C.amberSoft}` : "none",
            }}
            onDragEnter={handleDragEnterTarget(UNSCHEDULED_DROP_KEY)}
            onDragOver={handleDragOverTarget}
            onDragLeave={handleDragLeaveTarget(UNSCHEDULED_DROP_KEY)}
            onDrop={handleDropUnscheduled}
          >
            <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>
              UNSCHEDULED ({unscheduledJobs.length})
            </div>
            {unscheduledJobs.length === 0 ? (
              <p className="text-[12px]" style={{ color: C.inkMuted }}>
                {dragOverKey === UNSCHEDULED_DROP_KEY ? "Drop to remove from the diary" : "Everything active has a date."}
              </p>
            ) : (
              <div className="space-y-1.5">
                {unscheduledJobs.map((j) => (
                  <div
                    key={j.id}
                    draggable
                    onDragStart={handleDragStart(j.id)}
                    onDragEnd={handleDragEnd}
                    onClick={(e) => toggleArm(j.id, e)}
                    className={`px-2.5 py-2 rounded-lg transition-all duration-150 ${justDroppedJobId === j.id ? "diary-drop-pulse" : ""}`}
                    style={{
                      background: armedJobId === j.id ? C.amberSoft : C.surfaceSunk,
                      border: `1px solid ${armedJobId === j.id ? C.amber : "transparent"}`,
                      opacity: draggingJobId === j.id ? 0.35 : 1,
                      cursor: draggingJobId === j.id ? "grabbing" : "grab",
                    }}
                  >
                    <div className="text-[12.5px] font-semibold truncate" style={{ color: C.ink }}>{j.clientName}</div>
                    <div className="text-[11px] truncate" style={{ color: C.inkMuted }}>{j.title}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------
   VIEW: Admin > Users
   Server-enforced (the API 403s anyone not in the "admin" Cognito
   group) — the sidebar/routing gate is just so non-admins never see a
   dead end, not the actual security boundary.
---------------------------------------------------------------- */
const OFFICE_ROLES = ["standard", "supervisor", "admin", "surveyor"];

function UserStatusBadge({ status }) {
  const styles = {
    active: { bg: C.tealSoft, fg: C.teal },
    invited: { bg: C.amberSoft, fg: C.amber },
    disabled: { bg: C.rustSoft, fg: C.rust },
  };
  const s = styles[status] || styles.invited;
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono tracking-wide"
      style={{ background: s.bg, color: s.fg }}
    >
      {status.toUpperCase()}
    </span>
  );
}

function AdminUsersView({ idToken, currentUserEmail }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showNewUser, setShowNewUser] = useState(false);
  const [newUser, setNewUser] = useState({ email: "", role: "standard" });
  const [busyUsername, setBusyUsername] = useState(null);

  const load = () => {
    setLoading(true);
    setError("");
    api
      .listUsers(idToken)
      .then(setUsers)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await api.createUser(idToken, newUser);
      setNewUser({ email: "", role: "standard" });
      setShowNewUser(false);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const withBusy = async (username, fn) => {
    setBusyUsername(username);
    setError("");
    try {
      await fn();
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyUsername(null);
    }
  };

  const handleRoleChange = (username, role) => withBusy(username, () => api.updateUser(idToken, username, { role }));
  const handleToggleEnabled = (u) => withBusy(u.username, () => api.updateUser(idToken, u.username, { enabled: !u.enabled }));
  const handleDelete = (u) => {
    if (!window.confirm(`Remove ${u.email}? This can't be undone.`)) return;
    withBusy(u.username, () => api.deleteUser(idToken, u.username));
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="font-display text-2xl font-bold" style={{ color: C.ink }}>Users</h1>
          <p className="text-sm mt-1" style={{ color: C.inkMuted }}>
            {loading ? "Loading…" : `${users.length} office ${users.length === 1 ? "account" : "accounts"}`}
          </p>
        </div>
        <Button variant="amber" icon={Plus} onClick={() => setShowNewUser((s) => !s)}>New user</Button>
      </div>

      {error && (
        <div className="mb-4 px-3 py-2.5 rounded-lg text-[13px] flex items-center gap-2" style={{ background: C.rustSoft, color: C.rust }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      {showNewUser && (
        <Card className="p-5 mb-4">
          <div className="text-[11px] font-mono font-semibold tracking-wide mb-3" style={{ color: C.inkFaint }}>ADD OFFICE USER</div>
          <form onSubmit={handleCreate} className="flex items-end gap-3">
            <div className="flex-1 max-w-xs">
              <Field
                label="EMAIL"
                value={newUser.email}
                onChange={(e) => setNewUser((u) => ({ ...u, email: e.target.value }))}
                placeholder="name@loads4less.co.uk"
                icon={Mail}
              />
            </div>
            <div>
              <div className="text-[11px] font-mono font-semibold tracking-wide mb-1.5" style={{ color: C.inkFaint }}>ROLE</div>
              <select
                value={newUser.role}
                onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value }))}
                className="text-sm rounded-lg px-3 py-2 outline-none capitalize"
                style={{ border: `1px solid ${C.border}`, color: C.ink }}
              >
                {OFFICE_ROLES.map((r) => (
                  <option key={r} value={r} className="capitalize">{r}</option>
                ))}
              </select>
            </div>
            <Button variant="amber" disabled={!newUser.email.trim()}>Add user</Button>
            <Button variant="ghost" onClick={() => setShowNewUser(false)}>Cancel</Button>
          </form>
          <p className="text-[12px] mt-3" style={{ color: C.inkFaint }}>
            They sign in with a temporary password and are prompted to set their own on first login. No email delivery is wired up yet — share the temporary password from the Cognito console for now.
          </p>
        </Card>
      )}

      <Card>
        <div
          className="grid grid-cols-[2fr_1fr_1fr_1fr_auto] gap-4 px-5 py-3 text-[11px] font-mono font-semibold tracking-wide"
          style={{ color: C.inkFaint, borderBottom: `1px solid ${C.border}` }}
        >
          <div>EMAIL</div>
          <div>ROLE</div>
          <div>STATUS</div>
          <div>CREATED</div>
          <div />
        </div>
        {users.map((u) => (
          <div
            key={u.username}
            className="grid grid-cols-[2fr_1fr_1fr_1fr_auto] gap-4 px-5 py-4 items-center"
            style={{ borderBottom: `1px solid ${C.border}`, opacity: busyUsername === u.username ? 0.5 : 1 }}
          >
            <div className="text-sm font-medium flex items-center gap-2" style={{ color: C.ink }}>
              {u.email}
              {u.email === currentUserEmail && <span className="text-[11px]" style={{ color: C.inkFaint }}>(you)</span>}
            </div>
            <select
              value={u.groups[0] || "standard"}
              disabled={busyUsername === u.username}
              onChange={(e) => handleRoleChange(u.username, e.target.value)}
              className="text-[13px] rounded-md px-2 py-1 outline-none w-fit capitalize"
              style={{ border: `1px solid ${C.border}`, color: C.ink, background: C.surface }}
            >
              {OFFICE_ROLES.map((r) => (
                <option key={r} value={r} className="capitalize">{r}</option>
              ))}
            </select>
            <div>
              <UserStatusBadge status={u.enabled ? (u.status === "CONFIRMED" ? "active" : "invited") : "disabled"} />
            </div>
            <div className="text-[13px]" style={{ color: C.inkMuted }}>
              {u.created ? new Date(u.created).toLocaleDateString() : "—"}
            </div>
            <div className="flex items-center gap-3 justify-end">
              <button
                title={u.enabled ? "Disable" : "Enable"}
                disabled={busyUsername === u.username}
                onClick={() => handleToggleEnabled(u)}
                style={{ color: C.inkFaint }}
              >
                {u.enabled ? <Ban size={15} /> : <RotateCcw size={15} />}
              </button>
              <button
                title="Remove"
                disabled={busyUsername === u.username}
                onClick={() => handleDelete(u)}
                style={{ color: C.rust }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
        {!loading && users.length === 0 && (
          <div className="px-5 py-10 text-center text-sm" style={{ color: C.inkFaint }}>No office users yet.</div>
        )}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------
   API <-> UI shape mapping
   The API returns Postgres column names (snake_case) as-is; the UI
   components (largely unchanged from the mockup) expect the camelCase
   shape the mock data used. Normalizing here keeps that boundary in one
   place instead of scattered through every view.
---------------------------------------------------------------- */
// pg returns `numeric` columns as strings (not JS numbers) to avoid
// silent precision loss — fine for round-tripping through JSON, but
// `.toFixed()`/arithmetic call sites throughout the UI assume real
// numbers, so this converts once here rather than at every usage site.
function numOrNull(v) {
  return v === null || v === undefined ? null : Number(v);
}

// job_date is a plain `date` column — pg still serializes it as a full
// ISO timestamp string (e.g. "2026-08-15T00:00:00.000Z"), which reads
// badly shown raw. Parsed from the Y-M-D prefix and rebuilt as a local
// midnight Date rather than passed through `new Date(iso)` directly, so a
// viewer west of UTC doesn't see the day roll back by one.
function formatJobDate(value) {
  if (!value) return "";
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return value;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function normalizeJob(j) {
  return {
    id: j.id,
    title: j.title,
    from: j.from_address ?? j.from ?? "",
    to: j.to_address ?? j.to ?? "",
    date: j.job_date ?? j.date ?? "",
    window: j.time_window ?? j.window ?? "",
    stage: j.stage ?? 1,
    quoteStatus: j.quote_status ?? j.quoteStatus ?? "draft",
    cubicFt: numOrNull(j.cubic_ft ?? j.cubicFt),
    crew: j.crew ?? "",
    vehicle: j.vehicle ?? "",
    quoteTotal: numOrNull(j.quote_total ?? j.quoteTotal),
    depositPaid: numOrNull(j.deposit_paid ?? j.depositPaid) ?? 0,
    quoteVersion: j.quote_version ?? j.quoteVersion ?? 1,
    invoiceTotal: numOrNull(j.invoice_total ?? j.invoiceTotal),
    paid: j.paid ?? false,
    updatedAt: j.updated_at ?? j.updatedAt ?? null,
    notes: j.notes ?? "",
    events: j.events,
    quoteHistory: j.quoteHistory ?? j.quote_history,
    // photoUrls: legacy flat list (leads, anything attached before rooms
    // had photos of their own) — left as-is, still shown where it already
    // was. photos: room-tagged, written going forward by AiRoomScanner via
    // POST /jobs/{jobId}/photos (job_photos table) — this is what lets a
    // room's card show only the photos actually taken of that room.
    photoUrls: j.photo_urls ?? j.photoUrls ?? [],
    photos: j.photos ?? [],
    inventory: (j.inventory || []).map((i) => ({ ...i, qty: Number(i.qty), cubic_ft: Number(i.cubic_ft) })),
  };
}

function normalizeClient(c) {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    contact: c.contact_name ?? c.contact ?? "",
    phone: c.phone ?? "",
    email: c.email ?? "",
    billingAddress: c.billing_address ?? c.billingAddress ?? "",
    jobs: (c.jobs || []).map(normalizeJob),
  };
}

/* ---------------------------------------------------------------
   ROOT APP
---------------------------------------------------------------- */
export default function App() {
  // undefined = checking for an existing session, null = signed out,
  // object ({ email, idToken }) = signed in.
  const [authUser, setAuthUser] = useState(undefined);
  const [clients, setClients] = useState([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [apiError, setApiError] = useState("");
  const [route, setRoute] = useState({ view: "dashboard" });
  // Owned here rather than inside CalendarView so the month you were
  // looking at survives opening a job from the Diary and coming back.
  const [diaryCursor, setDiaryCursor] = useState(() => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), 1);
  });

  // Office ID tokens are only valid for 1 hour (cognito.tf) and nothing
  // else in this app refreshes them — without this, a tab left open past
  // that hour starts getting "Unauthorized" from every API call until the
  // page is reloaded. getCurrentSession() -> user.getSession() already
  // knows how to silently use the refresh token when the cached one has
  // expired; it just needs to actually be called again periodically to do
  // that before a real request hits the stale token.
  useEffect(() => {
    getCurrentSession().then(setAuthUser);
    const interval = setInterval(() => {
      getCurrentSession().then(setAuthUser);
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Keyed on the email, not the authUser object — the background token
  // refresh above hands back a new authUser object every 5 minutes even
  // when nothing about the signed-in user actually changed, and this
  // fetch returns lightweight job rows with no inventory/photos (see
  // listClients in data-api). Re-running on every refresh raced against
  // the single-job detail fetch below: whichever finished last won, and
  // since this is the bigger query (every client's every job) it usually
  // finished after — silently wiping the inventory/photos a currently
  // open survey had just loaded until the next navigation reloaded them.
  useEffect(() => {
    if (!authUser) return;
    setLoadingClients(true);
    setApiError("");
    api
      .listClients(authUser.idToken)
      .then((rows) => setClients(rows.map(normalizeClient)))
      .catch((err) => setApiError(err.message))
      .finally(() => setLoadingClients(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.email]);

  const client = useMemo(() => clients.find((c) => c.id === route.clientId), [clients, route.clientId]);
  const job = useMemo(() => client?.jobs.find((j) => j.id === route.jobId), [client, route.jobId]);

  const authGroups = authUser?.groups || [];
  const isAdmin = authGroups.includes("admin");
  // Exclusive: surveyor is meant as a standalone restricted role, not an
  // add-on — someone deliberately granted both surveyor and a full staff
  // role keeps full CRM access rather than losing it because of the
  // narrower group.
  const isSurveyorOnly =
    authGroups.includes("surveyor") && !authGroups.some((g) => ["admin", "supervisor", "standard"].includes(g));
  const SURVEYOR_VIEWS = ["surveyorHome", "surveyorNew", "surveyorSurvey"];

  // Bidirectional on purpose, not just "surveyor -> surveyorHome": route
  // state isn't cleared by sign-out, so signing out of a surveyor session
  // and straight into a CRM one (or vice versa, e.g. shared/kiosk device)
  // would otherwise leave the new session stranded on the previous
  // session's screen — a surveyorHome/surveyorNew/surveyorSurvey view has
  // no role check of its own at render time, the same as most other
  // views here, so this is the one place that actually enforces it.
  useEffect(() => {
    if (!authUser) return;
    const onSurveyorView = SURVEYOR_VIEWS.includes(route.view);
    if (isSurveyorOnly && !onSurveyorView) {
      setRoute({ view: "surveyorHome" });
    } else if (!isSurveyorOnly && onSurveyorView) {
      setRoute({ view: "dashboard" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser]);

  // listClients only returns lightweight job fields (see normalizeClient) —
  // inventory/events/quoteHistory only come back from a single-job fetch,
  // so opening a job's screens (Survey, Quote, Tracker) needs one on
  // arrival. Keyed on the job id, not the job object, so it doesn't refire
  // just because local edits replace that job's object identity. Also
  // fires for surveyorSurvey — same need to hydrate a resumed survey's
  // inventory, just reached via a different view.
  //
  // Keyed on authUser?.email rather than authUser itself for the same
  // reason as the listClients effect above — the background token refresh
  // shouldn't cause an unnecessary refetch every 5 minutes just because it
  // handed back a new authUser object.
  useEffect(() => {
    if (!authUser || !route.jobId || (route.view !== "job" && route.view !== "surveyorSurvey")) return;
    api
      .getJob(authUser.idToken, route.jobId)
      .then((data) => {
        const detailed = normalizeJob(data);
        setClients((cs) =>
          cs.map((c) =>
            c.id !== route.clientId
              ? c
              : { ...c, jobs: c.jobs.map((j) => (j.id === route.jobId ? { ...j, ...detailed } : j)) }
          )
        );
      })
      .catch((err) => setApiError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.email, route.view, route.jobId]);

  const screenForStage = (stage) => (stage <= 1 ? "survey" : stage === 2 || stage === 3 ? "quote" : stage === 4 ? "schedule" : stage === 5 ? "tracker" : "invoice");

  const openClient = (clientId) => setRoute({ view: "client", clientId });
  const openJob = (jobItem) => setRoute({ view: "job", clientId: client.id, jobId: jobItem.id, screen: screenForStage(jobItem.stage) });
  // Same as openJob, but for screens with no client already in context
  // (Dashboard, Diary) — those need the clientId passed explicitly rather
  // than closing over whichever client happens to be routed right now.
  // `from` records which screen sent us here so the breadcrumb can lead
  // back to it instead of always defaulting to Clients — see crumbs below.
  const openJobDirect = (clientId, jobItem, from) => setRoute({ view: "job", clientId, jobId: jobItem.id, screen: screenForStage(jobItem.stage), from });
  const setJobScreen = (screen) => setRoute((r) => ({ ...r, screen }));

  const createClient = async (form) => {
    setApiError("");
    try {
      const created = await api.createClient(authUser.idToken, {
        type: form.type,
        name: form.name.trim(),
        contact: form.contact.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        billingAddress: form.billingAddress.trim(),
      });
      const newClient = normalizeClient(created);
      setClients((cs) => [newClient, ...cs]);
      setRoute({ view: "client", clientId: newClient.id });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Surveyor-mode equivalent of createClient + createJob together — a
  // surveyor standing in someone's living room just needs "who is this and
  // where", not the CRM's separate Client/Job wizard steps. Defaults
  // type to "Individual" and derives a job title, neither of which a
  // surveyor should need to think about; office can correct either later.
  const createSurveyorSurvey = async (form) => {
    const name = form.name.trim();
    const address = form.address.trim();
    const createdClient = await api.createClient(authUser.idToken, {
      type: "Individual",
      name,
      contact: name,
      phone: form.phone.trim(),
      email: form.email.trim(),
      billingAddress: address,
    });
    const newClient = normalizeClient(createdClient);
    const createdJob = await api.createJob(authUser.idToken, newClient.id, {
      title: `${name} — Survey`,
      from: address,
      to: "",
      date: null,
      window: null,
    });
    const newJob = normalizeJob(createdJob);
    setClients((cs) => [{ ...newClient, jobs: [newJob] }, ...cs]);
    setRoute({ view: "surveyorSurvey", clientId: newClient.id, jobId: newJob.id });
  };

  // The backend turns this into a demotion, not a pure delete — it reopens
  // (or synthesizes) the enquiry this client came from before removing the
  // client row (see data-api's deleteClient) — so only the local `clients`
  // list needs trimming here; nothing needs adding to `leads` client-side,
  // since EnquiriesView re-fetches from the API itself on next visit rather
  // than reading from this component's state.
  const deleteClient = async (clientId) => {
    setApiError("");
    try {
      await api.deleteClient(authUser.idToken, clientId);
      setClients((cs) => cs.filter((c) => c.id !== clientId));
      setRoute({ view: "clients" });
    } catch (err) {
      setApiError(err.message);
    }
  };

  const createJob = async (form) => {
    setApiError("");
    try {
      const created = await api.createJob(authUser.idToken, route.clientId, {
        title: form.title.trim(),
        from: form.from.trim(),
        to: form.to.trim(),
        // job_date is a real `date` column — Postgres rejects "" (only
        // NULL or a valid date literal), so an empty/optional field has to
        // become null, not "".
        date: form.date.trim() || null,
        window: form.window.trim() || null,
      });
      const newJob = normalizeJob(created);
      setClients((cs) => cs.map((c) => (c.id === route.clientId ? { ...c, jobs: [newJob, ...c.jobs] } : c)));
      setRoute({ view: "client", clientId: route.clientId });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Lands the office user straight into the new Job's Survey screen —
  // the natural next step toward a quote — rather than just marking the
  // lead converted and leaving them to go find the new client themselves.
  const convertLead = async (leadId) => {
    setApiError("");
    try {
      const result = await api.convertLead(authUser.idToken, leadId);
      const newClient = normalizeClient({ ...result.client, jobs: [result.job] });
      setClients((cs) => [newClient, ...cs]);
      setRoute({ view: "job", clientId: newClient.id, jobId: result.job.id, screen: "survey" });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Same conversion as above, but for the Dashboard's "approve the AI
  // draft" action — deliberately doesn't navigate anywhere. The whole
  // point of the dashboard being a single pane of tasks is that approving
  // one doesn't yank you off to a different screen; the lead just
  // disappears from the list once it's actually been converted and
  // emailed, which is real, not simulated — same convertLead, same
  // sendClientEmail/addInteraction the client record's own Send email
  // button uses.
  const approveDraftReply = async (lead, subject, body) => {
    const result = await api.convertLead(authUser.idToken, lead.id);
    const newClient = normalizeClient({ ...result.client, jobs: [result.job] });
    setClients((cs) => [newClient, ...cs]);
    const sent = await api.sendClientEmail(authUser.idToken, newClient.id, {
      to: newClient.email,
      subject,
      body,
    });
    await api.addInteraction(authUser.idToken, newClient.id, {
      type: "email",
      direction: "outbound",
      subject,
      notes: body,
      createdBy: authUser.email,
      messageId: sent.messageId,
      jobId: result.job.id,
    });
    return newClient;
  };

  // The "approve" step of the AI video-survey demo — from here on it's
  // exactly the same three real API calls New client / New job / Add
  // inventory item already make from their own forms, just driven by the
  // (illustrative) items Bedrock would have detected instead of someone
  // typing them in. Lands on the real Quote screen, computed from these
  // real inventory rows, where the existing Send quote button needs
  // nothing special to work.
  const createJobFromAiVideoSurvey = async (demo, selectedItems) => {
    setApiError("");
    try {
      const client = normalizeClient(
        await api.createClient(authUser.idToken, {
          type: "Individual",
          name: demo.clientName,
          contact: demo.clientName,
          phone: demo.contactPhone,
          email: demo.email,
          billingAddress: demo.fromAddress,
        })
      );
      const job = normalizeJob(
        await api.createJob(authUser.idToken, client.id, {
          title: "Domestic removal — AI video survey",
          from: demo.fromAddress,
          to: demo.toAddress,
          date: null,
          window: null,
        })
      );
      const inventory = [];
      for (const item of selectedItems) {
        inventory.push(
          await api.addInventoryItem(authUser.idToken, job.id, {
            room: item.room,
            itemName: item.name,
            qty: item.qty,
            cubicFt: item.cuft,
            packingCategory: item.packing || "none",
            notes: "Detected from AI video survey review",
          })
        );
      }
      setClients((cs) => [{ ...client, jobs: [{ ...job, inventory }] }, ...cs]);
      setRoute({ view: "job", clientId: client.id, jobId: job.id, screen: "quote" });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Merges a partial job update into local state without a full refetch —
  // every one of the handlers below (inventory, notes, quote save) ends
  // with this same shape, so it's pulled out once.
  const patchJobInState = (jobId, patch) => {
    setClients((cs) =>
      cs.map((c) =>
        c.id !== route.clientId ? c : { ...c, jobs: c.jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j)) }
      )
    );
  };

  // Same idea as patchJobInState, but not scoped to route.clientId — the
  // Diary schedules jobs across every client at once, so it has to find
  // whichever client actually owns the job being moved rather than
  // assuming the currently-routed one.
  const patchJobAnywhere = (jobId, patch) => {
    setClients((cs) => cs.map((c) => ({ ...c, jobs: c.jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j)) })));
  };

  const assignJobDate = async (jobId, dateStr) => {
    setApiError("");
    try {
      await api.updateJob(authUser.idToken, jobId, { job_date: dateStr });
      patchJobAnywhere(jobId, { date: dateStr || "" });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Deliberately not routed through patchJobInState — handleAiItemsAccepted
  // (SurveyView/SurveyorSurveyView) calls this in a loop for every item a
  // scan detects, awaiting each API call in turn. patchJobInState's
  // `[...(job.inventory||[]), created]` would compute the new array from
  // whatever `job` this specific closure of addInventoryItem captured at
  // render time — the SAME stale snapshot for every iteration of that
  // loop, since the closure doesn't change mid-loop just because state
  // updated elsewhere. Each item after the first would then overwrite the
  // one(s) before it in local state (still correctly saved server-side,
  // just invisible on screen until a refetch). Building the new array
  // inside setClients's updater instead reads the true latest state each
  // time, since React always applies updater functions against current
  // state regardless of which render created the closure.
  const addInventoryItem = async (room, itemName, qty, cubicFt, packingCategory, notes, photoUrls) => {
    setApiError("");
    try {
      const created = await api.addInventoryItem(authUser.idToken, route.jobId, {
        room,
        itemName,
        qty,
        cubicFt,
        packingCategory,
        notes: notes || null,
        photoUrls: photoUrls || [],
      });
      setClients((cs) =>
        cs.map((c) =>
          c.id !== route.clientId
            ? c
            : { ...c, jobs: c.jobs.map((j) => (j.id === route.jobId ? { ...j, inventory: [...(j.inventory || []), created] } : j)) }
        )
      );
    } catch (err) {
      setApiError(err.message);
    }
  };

  // Room-tagged photos (job_photos), separate from the legacy flat
  // job.photoUrls — see normalizeJob. Same functional-setClients pattern
  // as addInventoryItem and for the same reason: a room can be scanned
  // more than once, and each scan's photos need to add to whatever that
  // room already has, not overwrite it based on a closure snapshot from
  // before an earlier scan's own update landed.
  const addJobPhotos = async (room, urls) => {
    setApiError("");
    try {
      const created = await api.addJobPhotos(authUser.idToken, route.jobId, { room, urls });
      setClients((cs) =>
        cs.map((c) =>
          c.id !== route.clientId
            ? c
            : { ...c, jobs: c.jobs.map((j) => (j.id === route.jobId ? { ...j, photos: [...(j.photos || []), ...created] } : j)) }
        )
      );
    } catch (err) {
      setApiError(err.message);
    }
  };

  // qty/cubic_ft come back from Postgres as numeric — the pg driver hands
  // those over as strings, same as everywhere else inventory rows are read
  // (see normalizeJob), so they're coerced here too rather than trusting
  // the API response's types directly.
  const updateInventoryItem = async (itemId, patch) => {
    setApiError("");
    try {
      const updated = await api.updateInventoryItem(authUser.idToken, route.jobId, itemId, patch);
      patchJobInState(route.jobId, {
        inventory: (job.inventory || []).map((i) =>
          i.id === itemId ? { ...i, ...updated, qty: Number(updated.qty), cubic_ft: Number(updated.cubic_ft) } : i
        ),
      });
    } catch (err) {
      setApiError(err.message);
    }
  };

  const deleteInventoryItem = async (itemId) => {
    setApiError("");
    try {
      await api.deleteInventoryItem(authUser.idToken, route.jobId, itemId);
      patchJobInState(route.jobId, { inventory: (job.inventory || []).filter((i) => i.id !== itemId) });
    } catch (err) {
      setApiError(err.message);
    }
  };

  // The API patch uses the raw Postgres column names (job_date, time_window
  // — see updateJob), but normalizeJob maps those onto differently-named
  // local fields (date, window). Merging the API patch straight into state
  // was a no-op for those two: it set job.job_date/job.time_window, which
  // nothing reads, while the actual job.date/job.window the ScheduleView
  // inputs are bound to never changed — hence the date picker updating the
  // dialog but not the box. Translate before merging.
  const JOB_FIELD_ALIASES = { job_date: "date", time_window: "window", photo_urls: "photoUrls" };
  const updateJobField = async (patch) => {
    setApiError("");
    try {
      await api.updateJob(authUser.idToken, route.jobId, patch);
      const localPatch = Object.fromEntries(Object.entries(patch).map(([k, v]) => [JOB_FIELD_ALIASES[k] || k, v]));
      patchJobInState(route.jobId, localPatch);
    } catch (err) {
      setApiError(err.message);
    }
  };

  const saveQuote = async ({ cubicFt, quoteTotal, changeDescription, advanceStage }) => {
    setApiError("");
    try {
      const nextVersion = (job.quoteVersion || 1) + 1;
      await api.updateJob(authUser.idToken, route.jobId, {
        cubic_ft: cubicFt,
        quote_total: quoteTotal,
        quote_version: nextVersion,
        ...(advanceStage ? { quote_status: "sent", ...(job.stage < 2 ? { stage: 2 } : {}) } : {}),
      });
      const historyEntry = await api.addQuoteHistory(authUser.idToken, route.jobId, {
        who: authUser.email,
        changeDescription,
      });
      patchJobInState(route.jobId, {
        cubicFt,
        quoteTotal,
        quoteVersion: nextVersion,
        ...(advanceStage ? { quoteStatus: "sent", ...(job.stage < 2 ? { stage: 2 } : {}) } : {}),
        quoteHistory: [historyEntry, ...(job.quoteHistory || [])],
      });

      // Best-effort, like the public site's enquiry-confirmation email —
      // a client-portal invite hiccup shouldn't block or fail "send quote"
      // itself, since the quote has already been recorded as sent above.
      if (advanceStage) {
        sendPortalInvite().catch((err) => console.error("portal invite failed:", err));
      }
    } catch (err) {
      setApiError(err.message);
    }
  };

  const sendPortalInvite = async () => {
    const invite = await api.createPortalInvite(authUser.idToken, route.jobId);
    if (!invite.email) return;
    const base = (import.meta.env.VITE_CLIENT_PORTAL_URL || "").replace(/\/$/, "");
    await api.sendPortalInviteNotify(authUser.idToken, route.jobId, {
      email: invite.email,
      clientName: invite.clientName,
      jobTitle: invite.jobTitle,
      portalUrl: `${base}/invite/${invite.token}`,
    });
  };

  // The client's decision on a sent quote — a separate action from saving
  // the quote itself, since it's the office recording what the client said
  // (by phone/email/portal), not the office changing the figures. Only
  // "accepted" advances the job to Scheduled (stage 3): a job must not
  // reach that stage on a quote nobody has actually agreed to yet.
  const recordQuoteDecision = async (decision) => {
    setApiError("");
    try {
      const patch = {
        quote_status: decision,
        ...(decision === "accepted" && job.stage < 3 ? { stage: 3 } : {}),
      };
      await api.updateJob(authUser.idToken, route.jobId, patch);
      const historyEntry = await api.addQuoteHistory(authUser.idToken, route.jobId, {
        who: authUser.email,
        changeDescription: decision === "accepted"
          ? "Client approved the quote — job moved to Scheduled"
          : "Client declined the quote",
      });
      patchJobInState(route.jobId, {
        quoteStatus: decision,
        ...(decision === "accepted" && job.stage < 3 ? { stage: 3 } : {}),
        quoteHistory: [historyEntry, ...(job.quoteHistory || [])],
      });
    } catch (err) {
      setApiError(err.message);
    }
  };

  const crumbs = route.view === "admin"
    ? [{ label: "Admin" }, { label: "Users" }]
    : route.view === "enquiries"
    ? [{ label: "Enquiries" }]
    : route.view === "dashboard"
    ? [{ label: "Dashboard" }]
    : route.view === "schedule"
    ? [{ label: "Diary" }]
    : route.view === "aiVideoReview"
    ? [{ label: "Dashboard", to: { view: "dashboard" } }, { label: "AI video survey review" }]
    : route.view === "job" && route.from === "dashboard"
    ? [{ label: "Dashboard", to: { view: "dashboard" } }]
    : route.view === "job" && route.from === "schedule"
    ? [{ label: "Diary", to: { view: "schedule" } }]
    : route.view === "surveyorHome"
    ? [{ label: "Surveys" }]
    : route.view === "surveyorNew"
    ? [{ label: "Surveys", to: { view: "surveyorHome" } }, { label: "New survey" }]
    : route.view === "surveyorSurvey"
    ? [{ label: "Surveys", to: { view: "surveyorHome" } }, { label: client?.name || "Survey" }]
    : [{ label: "Clients", to: { view: "clients" } }];
  if (route.view === "newClient") crumbs.push({ label: "New client" });
  if (client && !SURVEYOR_VIEWS.includes(route.view)) crumbs.push({ label: client.name, to: { view: "client", clientId: client.id } });
  if (route.view === "newJob") crumbs.push({ label: "New job" });
  if (job && !SURVEYOR_VIEWS.includes(route.view)) crumbs.push({ label: job.id });

  if (authUser === undefined) {
    return <div style={{ background: C.bg, minHeight: "100vh" }} />;
  }

  if (authUser === null) {
    return <LoginView onSignedIn={setAuthUser} />;
  }

  return (
    <div className={`flex flex-col ${isSurveyorOnly ? "" : "md:flex-row"} w-full`} style={{ background: C.bg, minHeight: "100vh" }}>
      <Sidebar
        view={route.view}
        userEmail={authUser.email}
        isAdmin={isAdmin}
        surveyorOnly={isSurveyorOnly}
        onNavigate={setRoute}
        onSignOut={() => { signOut(); setAuthUser(null); setClients([]); setRoute({ view: "dashboard" }); }}
      />
      <div className="flex-1 min-w-0">
        <div className="px-4 sm:px-8 py-4 flex items-center justify-between" style={{ borderBottom: `1px solid ${C.border}`, background: C.surface }}>
          <Breadcrumb crumbs={crumbs} onNavigate={setRoute} />
        </div>
        {apiError && (
          <div className="px-4 sm:px-8 py-2.5 text-[13px] flex items-center justify-between" style={{ background: C.rustSoft, color: C.rust }}>
            <span className="flex items-center gap-2"><AlertTriangle size={14} /> {apiError}</span>
            <button onClick={() => setApiError("")} className="font-semibold">Dismiss</button>
          </div>
        )}
        <div className="px-4 sm:px-8 py-5 sm:py-7 max-w-6xl">
          {route.view === "dashboard" && (
            <DashboardView clients={clients} idToken={authUser.idToken} onOpenJob={(clientId, jobItem) => openJobDirect(clientId, jobItem, "dashboard")} onNavigate={setRoute} onApproveDraftReply={approveDraftReply} />
          )}
          {route.view === "schedule" && (
            <CalendarView
              clients={clients}
              onAssignJobDate={assignJobDate}
              onOpenJob={(clientId, jobItem) => openJobDirect(clientId, jobItem, "schedule")}
              cursor={diaryCursor}
              onCursorChange={setDiaryCursor}
            />
          )}
          {route.view === "clients" && (
            <ClientListView clients={clients} loading={loadingClients} onOpenClient={openClient} onNewClient={() => setRoute({ view: "newClient" })} />
          )}
          {route.view === "newClient" && (
            <NewClientView onCancel={() => setRoute({ view: "clients" })} onCreate={createClient} />
          )}
          {route.view === "newJob" && client && (
            <NewJobView client={client} onCancel={() => setRoute({ view: "client", clientId: client.id })} onCreate={createJob} />
          )}
          {route.view === "client" && client && (
            <ClientDetailView
              client={client}
              onBack={() => setRoute({ view: "clients" })}
              onOpenJob={openJob}
              onNewJob={() => setRoute({ view: "newJob", clientId: client.id })}
              onDeleteClient={deleteClient}
              idToken={authUser.idToken}
              currentUserEmail={authUser.email}
            />
          )}
          {route.view === "job" && client && job && (
            <JobShell
              client={client}
              job={job}
              screen={route.screen}
              setScreen={setJobScreen}
              onAddInventoryItem={addInventoryItem}
              onUpdateInventoryItem={updateInventoryItem}
              onDeleteInventoryItem={deleteInventoryItem}
              onUpdateJobField={updateJobField}
              onAddJobPhotos={addJobPhotos}
              onSaveQuote={saveQuote}
              onRecordQuoteDecision={recordQuoteDecision}
              idToken={authUser.idToken}
              currentUserEmail={authUser.email}
            />
          )}
          {route.view === "admin" && isAdmin && (
            <AdminUsersView idToken={authUser.idToken} currentUserEmail={authUser.email} />
          )}
          {route.view === "enquiries" && (
            <EnquiriesView idToken={authUser.idToken} onConvert={convertLead} onOpenClient={openClient} />
          )}
          {route.view === "aiVideoReview" && (
            <AiVideoReviewView
              demo={AI_VIDEO_DEMOS.find((d) => d.id === route.demoId) || AI_VIDEO_DEMOS[0]}
              onBack={() => setRoute({ view: "dashboard" })}
              onApprove={createJobFromAiVideoSurvey}
            />
          )}
          {route.view === "surveyorHome" && (
            <SurveyorHomeView
              clients={clients}
              onOpenSurvey={(clientId, jobId) => setRoute({ view: "surveyorSurvey", clientId, jobId })}
              onNewSurvey={() => setRoute({ view: "surveyorNew" })}
            />
          )}
          {route.view === "surveyorNew" && (
            <SurveyorNewClientView onCancel={() => setRoute({ view: "surveyorHome" })} onCreate={createSurveyorSurvey} />
          )}
          {route.view === "surveyorSurvey" && client && job && (
            <SurveyorSurveyView
              client={client}
              job={job}
              idToken={authUser.idToken}
              onAddInventoryItem={addInventoryItem}
              onUpdateInventoryItem={updateInventoryItem}
              onDeleteInventoryItem={deleteInventoryItem}
              onAddJobPhotos={addJobPhotos}
              onFinish={() => setRoute({ view: "surveyorHome" })}
            />
          )}
        </div>
      </div>
    </div>
  );
}
