"use client";

import FormMappingPage from "@/app/form-mapping/page";

/**
 * Chromeless embed-only Form Mapping route for isolated iframe integration
 * inside external dashboards (shows ONLY Meta Form Mapping; hides sidebar,
 * top bar, and Cross-Pitch Mapping).
 */
export default function EmbedFormMappingPage() {
  return <FormMappingPage />;
}
