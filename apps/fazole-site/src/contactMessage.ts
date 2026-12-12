export interface ContactMessage {
  readonly email?: string;
  readonly phone?: string;
  readonly message?: string;
  readonly website?: string;
}

const LIMITS = { email: 254, phone: 40, message: 4000, website: 500 } as const;
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(v);

const field = (b: Record<string, unknown>, k: keyof typeof LIMITS) => {
  const v = b[k];
  return v === undefined
    ? undefined
    : typeof v === "string" && v.length <= LIMITS[k]
      ? v.trim() || undefined
      : null;
};

export const parseContactMessage = (v: unknown): ContactMessage | null => {
  if (!isRecord(v)) return null;
  const email = field(v, "email");
  const phone = field(v, "phone");
  const message = field(v, "message");
  const website = field(v, "website");
  if (
    [email, phone, message, website].includes(null) ||
    (email && !isEmail(email)) ||
    (phone && phone.length < 3) ||
    (!email && !phone)
  )
    return null;
  return {
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(message ? { message } : {}),
    ...(website ? { website } : {}),
  };
};

export const formatContactMessage = (c: ContactMessage) =>
  [
    c.email && `Email: ${c.email}`,
    c.phone && `Phone: ${c.phone}`,
    ...(c.message ? ["", c.message] : []),
  ]
    .filter((s): s is string => typeof s === "string")
    .join("\n");

export const contactMessageSubject = (c: ContactMessage) =>
  `fazole.fit: ${c.email ?? c.phone ?? ""}`;
