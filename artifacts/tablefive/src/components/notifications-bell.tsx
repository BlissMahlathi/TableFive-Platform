import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { formatDate } from "@/lib/format";
import { useSession } from "@/hooks/use-session";

type NotificationItem = {
  id: number;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
};

const KEY = ["notifications"] as const;

export function NotificationsBell() {
  const { isLoaded, isSignedIn } = useSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const notifications = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<NotificationItem[]> => {
      const response = await fetch("/api/notifications");
      if (!response.ok) return [];
      return response.json() as Promise<NotificationItem[]>;
    },
    enabled: isLoaded && isSignedIn,
    staleTime: 30_000,
  });

  const markRead = useMutation({
    mutationFn: async (id: number) => {
      await fetch(`/api/notifications/${id}/read`, { method: "PATCH" });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: KEY }),
  });

  if (!isLoaded || !isSignedIn) return null;
  const items = notifications.data ?? [];
  const unread = items.filter((n) => !n.isRead).length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((cur) => !cur)}
        aria-label={`Notifications (${unread} unread)`}
        aria-expanded={open}
        className="relative grid size-11 place-items-center rounded-full bg-secondary hover:bg-secondary/80"
        data-testid="button-notifications"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground">
            {unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 top-13 z-50 w-80 max-w-[90vw] rounded-2xl border-2 border-border bg-card p-3 shadow-xl">
          <div className="flex items-center justify-between border-b border-border pb-2">
            <p className="font-display text-base font-bold">Notifications</p>
            <button type="button" onClick={() => setOpen(false)} className="text-xs font-semibold text-muted-foreground hover:text-ink">
              Close
            </button>
          </div>
          {!items.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto">
              {items.map((n) => (
                <li key={n.id} className="py-2.5 text-sm">
                  <button
                    type="button"
                    onClick={() => { if (!n.isRead) markRead.mutate(n.id); }}
                    className={`w-full text-left ${n.isRead ? "opacity-65" : ""}`}
                  >
                    <p className="font-semibold">{n.title}</p>
                    <p className="mt-0.5 text-muted-foreground">{n.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatDate(n.createdAt, true)}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
