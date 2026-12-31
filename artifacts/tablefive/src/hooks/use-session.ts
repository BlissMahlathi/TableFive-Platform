import { useEffect } from "react";
import { useAuth } from "@clerk/react";
import { getGetMeQueryKey, useGetMe } from "@workspace/api-client-react";

/** Clerk session plus the matching TableFive user record. */
export function useSession() {
  const { isLoaded, isSignedIn } = useAuth();
  const me = useGetMe({
    query: { enabled: isLoaded && !!isSignedIn, queryKey: getGetMeQueryKey() },
  });
  return { isLoaded, isSignedIn: !!isSignedIn, me };
}

export function useTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} | TableFive` : "TableFive | Independent food, one table";
  }, [title]);
}
