import { Link } from "wouter";
import { EmptyState, btn } from "@/components/states";
import { useTitle } from "@/hooks/use-session";

export default function NotFound() {
  useTitle("Page not found");
  return (
    <EmptyState
      heading="h1"
      title="Nothing on this plate"
      body="The page you were after is not here."
      action={
        <Link href="/" className={btn.ink} data-testid="link-not-found-home">
          Back to the table
        </Link>
      }
    />
  );
}
