const encoder = new TextEncoder();

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashOtp(email: string, code: string, pepper = ''): Promise<string> {
  return sha256Hex(`otp:${email.toLowerCase().trim()}:${code}:${pepper}`);
}

export function generateSixDigitCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = (arr[0] ?? 0) % 1_000_000;
  return num.toString().padStart(6, '0');
}

export function generateOpaqueToken(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function maskAccountNumber(acc: string | null | undefined): string {
  if (!acc) return '****';
  const cleaned = acc.replace(/\s+/g, '');
  if (cleaned.length <= 4) return `****${cleaned}`;
  return `${'*'.repeat(Math.min(cleaned.length - 4, 8))}${cleaned.slice(-4)}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
