function clean(value, max = 200) {
  return String(value || '').trim().slice(0, max);
}

export function buildButtondownSubscriberPayload({ email, source, ipAddress, referrerUrl, tagsEnabled = false }) {
  const payload = {
    email_address: clean(email, 160).toLowerCase(),
    // Explicitly request double opt-in. With collision behavior "add", this
    // also asks Buttondown to send a fresh confirmation on a retry.
    type: 'unactivated',
    metadata: { source: clean(source) || 'website' },
  };

  const ip = clean(ipAddress, 64);
  if (ip && ip !== 'local') payload.ip_address = ip;

  const referrer = clean(referrerUrl, 500);
  if (referrer) payload.referrer_url = referrer;

  // Creating a new tag requires a Buttondown plan that includes tags
  // (Basic or higher). The free plan must not receive tags by default.
  if (tagsEnabled) payload.tags = ['goc-viet-vu-van-khanh'];

  return payload;
}

function sanitizedCode(value) {
  const code = clean(value, 80).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return code || null;
}

export function buttondownErrorStatus(httpStatus, data) {
  const candidates = [
    data?.code,
    data?.error_code,
    data?.error?.code,
    data?.detail?.code,
    Array.isArray(data?.errors) ? data.errors[0]?.code : null,
  ];
  const code = candidates.map(sanitizedCode).find(Boolean);
  return code ? `error_${httpStatus}_${code}` : `error_${httpStatus}`;
}
