import React from "react";
import type { SVGProps } from "react";

export type IconName =
  | "devices"
  | "properties"
  | "collapse"
  | "filter"
  | "warning"
  | "log"
  | "page"
  | "new"
  | "open"
  | "save"
  | "select"
  | "line"
  | "polyline"
  | "circle"
  | "arc"
  | "pin"
  | "wire"
  | "junction"
  | "text"
  | "rectangle"
  | "ellipse"
  | "note"
  | "net"
  | "undo"
  | "redo"
  | "rotate"
  | "mirror"
  | "duplicate"
  | "delete"
  | "export"
  | "audit"
  | "check"
  | "close"
  | "chevron"
  | "eye"
  | "eye-off";

export function Icon({
  name,
  ...props
}: { name: IconName } & SVGProps<SVGSVGElement>) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...props,
  };
  switch (name) {
    case "devices":
      return <svg {...common}><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" /></svg>;
    case "properties":
    case "collapse":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" />
        <path d={name === "properties" ? "M15 4v16" : "M9 4v16"} /></svg>;
    case "filter":
      return <svg {...common}><path d="M3 7h4m4 0h10M3 17h10m4 0h4" />
        <circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></svg>;
    case "warning":
      return <svg {...common}><path d="m12 3 10 17H2zM12 9v4m0 3v.5" /></svg>;
    case "log":
      return <svg {...common}><rect x="2" y="4" width="20" height="16" rx="3" />
        <path d="m6 9 3 3-3 3m6 0h5" /></svg>;
    case "page":
      return <svg {...common}><path d="M5 3h10l4 4v14H5zM14 3v5h5" /></svg>;
    case "new":
      return (
        <svg {...common}>
          <path d="M6 3h8l4 4v14H6z" />
          <path d="M14 3v5h5M9 13h6M12 10v6" />
        </svg>
      );
    case "open":
      return (
        <svg {...common}>
          <path d="M3 7h7l2 2h9v10H3z" />
          <path d="M3 7V5h7l2 2" />
        </svg>
      );
    case "save":
      return (
        <svg {...common}>
          <path d="M4 3h14l2 2v16H4z" />
          <path d="M8 3v6h8V3M8 21v-7h8v7" />
        </svg>
      );
    case "select":
      return (
        <svg {...common}>
          <path d="m5 3 13 9-6 1 3 7-3 1-3-7-4 4z" />
        </svg>
      );
    case "line":
      return (
        <svg {...common}>
          <path d="M5 19 19 5" />
          <circle cx="5" cy="19" r="1.5" fill="currentColor" />
          <circle cx="19" cy="5" r="1.5" fill="currentColor" />
        </svg>
      );
    case "polyline":
      return (
        <svg {...common}>
          <path d="m3 18 6-11 6 7 6-9" />
          <circle cx="3" cy="18" r="1.2" fill="currentColor" />
          <circle cx="9" cy="7" r="1.2" fill="currentColor" />
          <circle cx="15" cy="14" r="1.2" fill="currentColor" />
          <circle cx="21" cy="5" r="1.2" fill="currentColor" />
        </svg>
      );
    case "circle":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
    case "arc":
      return (
        <svg {...common}>
          <path d="M4 17a9 9 0 0 1 16 0" />
          <circle cx="4" cy="17" r="1.5" fill="currentColor" />
          <circle cx="20" cy="17" r="1.5" fill="currentColor" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M3 12h12M15 7v10" />
          <circle cx="18" cy="12" r="3" />
        </svg>
      );
    case "wire":
      return (
        <svg {...common}>
          <path d="M3 17h8V6h10" />
          <circle cx="3" cy="17" r="1.5" fill="currentColor" />
          <circle cx="21" cy="6" r="1.5" fill="currentColor" />
        </svg>
      );
    case "junction":
      return (
        <svg {...common}>
          <path d="M12 3v18M3 12h18" />
          <circle cx="12" cy="12" r="3.2" fill="currentColor" />
        </svg>
      );
    case "text":
      return (
        <svg {...common}>
          <path d="M5 5h14M12 5v14M8 19h8" />
        </svg>
      );
    case "rectangle":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="14" rx="1" />
        </svg>
      );
    case "ellipse":
      return (
        <svg {...common}>
          <ellipse cx="12" cy="12" rx="8" ry="6" />
        </svg>
      );
    case "note":
      return (
        <svg {...common}>
          <path d="M4 4h16v12l-4 4H4z" />
          <path d="M16 20v-4h4M7 8h10M7 12h6" />
        </svg>
      );
    case "net":
      return (
        <svg {...common}>
          <path d="M4 17h7l4-10h5" />
          <path d="M4 14v6M1 17h6" />
        </svg>
      );
    case "undo":
      return (
        <svg {...common}>
          <path d="m8 7-5 5 5 5" />
          <path d="M4 12h9a7 7 0 0 1 7 7" />
        </svg>
      );
    case "redo":
      return (
        <svg {...common}>
          <path d="m16 7 5 5-5 5" />
          <path d="M20 12h-9a7 7 0 0 0-7 7" />
        </svg>
      );
    case "rotate":
      return (
        <svg {...common}>
          <path d="M20 7V3l-2 2a8 8 0 1 0 2 10" />
        </svg>
      );
    case "mirror":
      return (
        <svg {...common}>
          <path d="M12 3v18M9 6 3 18h6zM15 6l6 12h-6z" />
        </svg>
      );
    case "duplicate":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="11" height="13" rx="1.5" />
          <path d="M9 8h11v12H9z" />
        </svg>
      );
    case "delete":
      return (
        <svg {...common}>
          <path d="M4 7h16M9 3h6l1 4H8zM6 7l1 14h10l1-14M10 11v6M14 11v6" />
        </svg>
      );
    case "export":
      return (
        <svg {...common}>
          <path d="M12 15V3m-5 5 5-5 5 5M4 14v7h16v-7" />
        </svg>
      );
    case "audit":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          <path d="m12 2 2 2-2 2M12 22l-2-2 2-2M2 12l2-2 2 2M22 12l-2 2-2-2" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="m4 12 5 5L20 6" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="m5 5 14 14M19 5 5 19" />
        </svg>
      );
    case "chevron":
      return (
        <svg {...common}>
          <path d="m9 5 7 7-7 7" />
        </svg>
      );
    case "eye":
      return (
        <svg {...common}>
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
          <circle cx="12" cy="12" r="2.6" />
        </svg>
      );
    case "eye-off":
      return (
        <svg {...common}>
          <path d="m4 5 16 14" />
          <path d="M9.5 6.6A11 11 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9" />
          <path d="M6.3 8.2A17 17 0 0 0 2 12s3.5 6 10 6a10 10 0 0 0 4.2-.9" />
        </svg>
      );
  }
}
