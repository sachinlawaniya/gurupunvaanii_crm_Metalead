import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center space-y-3 text-center">
      <h2 className="text-xl font-semibold text-[#2E3133]">Page Not Found</h2>
      <p className="text-sm text-[#666A6E]">The requested view does not exist.</p>
      <Link
        href="/"
        className="rounded-lg bg-[#D97D16] px-4 py-2 text-sm font-semibold text-white hover:bg-[#B8660C]"
      >
        Back to Overview
      </Link>
    </div>
  );
}
