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

export function buttondownErrorStatus(httpStatus, data) {
  const code = buttondownErrorCode(data);
  return code ? `error_${httpStatus}_${code}` : `error_${httpStatus}`;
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
// Turnstile. Retry exactly once with its official bypass header, but only
// after the caller reserves one slot from a strict global hourly budget
// (Buttondown itself allows only five bypass requests/hour/newsletter).
// The payload is unchanged: type stays "unactivated" for double opt-in and
// the caller must not include tags.
export async function createButtondownSubscriber({ apiKey, payload, reserveBypass, fetchImpl = fetch }) {
  let response;
  try {
    response = await buttondownRequest(fetchImpl, apiKey, payload, false);
  } catch {
    return { status: 'error_network', confirmationEmailSent: false };
  }
  if (response.ok) return { status: 'pending_confirmation', confirmationEmailSent: true };

  const data = await response.json().catch(() => null);
  const blocked = response.status === 400 && buttondownErrorCode(data) === 'subscriber_blocked';
  if (!blocked) {
    return { status: buttondownErrorStatus(response.status, data), confirmationEmailSent: false };
  }

  let reserved = false;
  try { reserved = Boolean(await reserveBypass?.()); } catch { reserved = false; }
  if (!reserved) {
    return { status: 'error_400_subscriber_blocked_bypass_budget', confirmationEmailSent: false };
  }

  let retry;
  try {
    retry = await buttondownRequest(fetchImpl, apiKey, payload, true);
  } catch {
    return { status: 'error_network_bypass', confirmationEmailSent: false };
  }
  if (retry.ok) return { status: 'pending_confirmation', confirmationEmailSent: true };
  const retryData = await retry.json().catch(() => null);
  return {
    status: `${buttondownErrorStatus(retry.status, retryData)}_bypass`,
    confirmationEmailSent: false,
  };
}

