import { Spinner } from "@/components/ui/spinner";

/** Shown under the nav while a signed-in page loads on the server. */
export default function Loading() {
  return (
    <div className="flex justify-center py-10">
      <Spinner className="h-6 w-6" />
    </div>
  );
}
