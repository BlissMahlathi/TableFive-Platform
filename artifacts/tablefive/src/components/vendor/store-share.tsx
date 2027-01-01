import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, Share2 } from "lucide-react";

export function StoreShare({ slug, name }: { slug: string; name: string }) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const origin = (import.meta.env.VITE_PUBLIC_ORIGIN as string | undefined)?.replace(/\/$/, "") || window.location.origin;
  const url = `${origin}/vendors/${encodeURIComponent(slug)}`;
  const text = `See ${name}'s menu on TableFive`;

  useEffect(() => {
    void QRCode.toDataURL(url, { width: 160, margin: 1 }).then(setQr).catch(() => setQr(""));
  }, [url]);

  async function copyLink() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  async function nativeShare() {
    await navigator.share?.({ title: name, text, url });
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-border p-4">
      {qr ? <img src={qr} alt={`QR code for ${name}`} width={160} height={160} loading="lazy" decoding="async" /> : null}
      <div className="flex flex-col gap-2">
        <p className="font-semibold">Share this storefront</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void copyLink()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-border px-3 font-semibold">
            <Copy className="size-4" aria-hidden="true" /> {copied ? "Copied" : "Copy link"}
          </button>
          <button type="button" onClick={() => void nativeShare()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-border px-3 font-semibold">
            <Share2 className="size-4" aria-hidden="true" /> Share
          </button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-xl border-2 border-border px-3 font-semibold"
          >
            WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}
