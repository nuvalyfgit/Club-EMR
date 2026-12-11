"use client";

import { useEffect } from "react";
import { Printer } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";

/** Opens the browser's print dialog once the invoice has rendered (?auto=1). */
export function AutoPrint() {
  useEffect(() => {
    const t = window.setTimeout(() => window.print(), 300);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className={buttonClass("primary", "md")}>
      <Printer className="h-4 w-4" /> Print
    </button>
  );
}
