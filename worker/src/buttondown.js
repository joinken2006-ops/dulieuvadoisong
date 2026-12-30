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

export function buttondownErrorCode(data) {
  const candidates = [
    data?.code,
    data?.error_code,
    data?.error?.code,
    data?.detail?.code,
    Array.isArray(data?.errors) ? data.errors[0]?.code : null,
  ];
  return candidates.map(sanitizedCode).find(Boolean) || null;
}

export function buttondownFirewallReasons(data) {
  const arrays = [
    data?.firewall_reasons,
    data?.metadata?.firewall_reasons,
    data?.error?.firewall_reasons,
    data?.detail?.firewall_reasons,
  ];
  const reasons = [];
  for (const array of arrays) {
    if (!Array.isArray(array)) continue;
    for (const item of array) {
      const raw = typeof item === 'string' ? item : item?.code || item?.type || item?.reason;
      const code = sanitizedCode(raw);
      if (code && !reasons.includes(code)) reasons.push(code);
      if (reasons.length >= 3) return reasons;
    }
  }
  return reasons;
}

export function buttondownErrorStatus(httpStatus, data) {
  const code = buttondownErrorCode(data);
  const base = code ? `error_${httpStatus}_${code}` : `error_${httpStatus}`;
  const reasons = buttondownFirewallReasons(data);
  return reasons.length ? `${base}_${reasons.join('_')}`.slice(0, 180) : base;
}

async function buttondownRequest(fetchImpl, apiKey, payload, bypassFirewall = false) {
  const headers = {
    authorization: `Token ${apiKey}`,
    'content-type': 'application/json',
    'x-buttondown-collision-behavior': 'add',
  };
  if (bypassFirewall) headers['x-buttondown-bypass-firewall'] = 'true';
  return fetchImpl('https://api.buttondown.com/v1/subscribers', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

// Buttondown's firewall can reject legitimate website signups even after
// Turnstile. Its bypass header is a no-op for an address blocked within the
// previous hour, so a retry after subscriber_blocked cannot rescue that
// address. For Turnstile-verified website signups, reserve one slot from a
// strict global hourly budget (Buttondown allows five bypass requests/hour/
// newsletter; caller caps at four) and send bypass on the FIRST request.
// If no slot is available, send a normal request and do not waste a retry.
// Payload stays type "unactivated" for double opt-in and must not include tags.
export async function createButtondownSubscriber({ apiKey, payload, reserveBypass, fetchImpl = fetch }) {
  let bypassFirewall = false;
  try { bypassFirewall = Boolean(await reserveBypass?.()); } catch { bypassFirewall = false; }

  let response;
  try {
    response = await buttondownRequest(fetchImpl, apiKey, payload, bypassFirewall);
  } catch {
    return { status: bypassFirewall ? 'error_network_bypass' : 'error_network', confirmationEmailSent: false };
  }
  if (response.ok) return { status: 'pending_confirmation', confirmationEmailSent: true };

  const data = await response.json().catch(() => null);
  const status = buttondownErrorStatus(response.status, data);
  return {
    status: bypassFirewall ? `${status}_bypass` : status,
    confirmationEmailSent: false,
  };
}
