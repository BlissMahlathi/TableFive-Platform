---
name: TableFive service setup
description: User-confirmed storage and transactional-email providers for TableFive.
---

TableFive uses Cloudflare R2 for file storage; do not use Supabase Storage. Resend is already configured on Vercel.

**Why:** The user supplied these project setup details and asked that they be used later.

**How to apply:** Do not assume Supabase Storage is the file-storage provider or ask the user to configure Resend again. Never read or expose secret values.
