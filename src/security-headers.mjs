// The Architecture tab embeds same-origin /characters/*-loop.html frames.
export const FRAME_POLICY = "frame-src 'self'; frame-ancestors 'self'";

export const SECURITY_HEADERS = Object.freeze({
  'x-frame-options': 'SAMEORIGIN',
  'referrer-policy': 'no-referrer',
  'content-security-policy': FRAME_POLICY,
});

export function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
}

// Keep the policies separate so the browser enforces both.
export function withFramePolicy(existing) {
  return [existing, FRAME_POLICY];
}
