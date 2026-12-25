import { redirect } from "next/navigation";

export default function CrossPitchMappingRedirectPage() {
  redirect("/form-mapping?tab=cross-pitch");
}
