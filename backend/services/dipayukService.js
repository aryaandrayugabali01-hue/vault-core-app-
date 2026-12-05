import crypto from 'node:crypto';

const DEFAULT_BASE_URL = 'https://www.dipayuk.com/api';
const INVOICE_TTL_MS = 10 * 60 * 1000;

function apiKey() {
  const key = process.env.DIPAYUK_API_KEY;
  if (!key) {
    const error = new Error('DIPAYUK_API_KEY is not configured on the API Worker.');
    error.code = 'DIPAYUK_API_KEY_MISSING';
    throw error;
  }
  return key;
}

function baseUrl() {
  let value = String(process.env.DIPAYUK_API_BASE_URL || DEFAULT_BASE_URL);
  while (value.endsWith('/')) value = value.slice(0,-1);
  return value;
}

function safeProviderMessage(value) {
  return String(value || 'Dipayuk rejected the request.')
    .replace(/([?&]apikey=)[^&\\s]+/gi, '$1[redacted]')
    .replace(/(authorization\\s*[:=]\\s*)[^,;\\s]+/gi, '$1[redacted]')
    .slice(0,240);
}

async function callDipayuk(endpoint, params) {
  const url = new URL(baseUrl() + '/' + endpoint);
  url.searchParams.set('apikey', apiKey());
  for (const [key,value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key,String(value));
  }
  const response = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  const nested = data?.data && typeof data.data === 'object' ? data.data : data;
  const providerStatus = String(data?.status || nested?.status || '').trim().toLowerCase();
  const providerMessage = firstValue(
    data?.error,data?.message,nested?.error,nested?.message,
    nested?.qris_status,nested?.status_message,nested?.description
  );
  const providerRejected = ['failed','failure','error','rejected'].includes(providerStatus);
  if (!response.ok || data?.error || providerRejected) {
    const error = new Error(safeProviderMessage(providerMessage));
    error.code = !response.ok
      ? 'DIPAYUK_' + endpoint.toUpperCase() + '_HTTP_' + response.status
      : 'DIPAYUK_' + endpoint.toUpperCase() + '_REJECTED';
    error.httpStatus = response.status;
    error.providerStatus = providerStatus || null;
    error.providerMessage = safeProviderMessage(providerMessage);
    throw error;
  }
  return data;
}

function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && String(value).trim() !== '');
}

export function normalizeDipayukQrImage(value) {
  const input = String(value || '').trim();
  if (!input || input.length > 2_000_000) throw new Error('Dipayuk response does not contain a valid qris_image.');
  const prefixes = ['data:image/png;base64,','data:image/jpeg;base64,','data:image/webp;base64,'];
  const dataPrefix = prefixes.find((prefix) => input.toLowerCase().startsWith(prefix));
  if (dataPrefix) {
    const payload = input.slice(dataPrefix.length);
    if (/^[A-Za-z0-9+/=]+$/.test(payload)) return input;
    throw new Error('Dipayuk qris_image data URI is invalid.');
  }
  if (input.startsWith('https://')) return input;
  if (/^[A-Za-z0-9+/=]+$/.test(input) && input.length > 100) return 'data:image/png;base64,' + input;
  throw new Error('Dipayuk qris_image format is not supported.');
}

export async function createDipayukInvoice({ amount, ref, note, callbackUrl }) {
  if (!Number.isSafeInteger(Number(amount)) || Number(amount) < 1) throw new Error('INVALID_DIPAYUK_AMOUNT');
  const data = await callDipayuk('create', {
    amount: Number(amount),
    ref,
    note,
    fee_by: 'merchant',
    callback_url: callbackUrl,
    qr_type: 'qris'
  });
  const nested = data?.data && typeof data.data === 'object' ? data.data : data;
  const id = firstValue(nested.id,nested.invoice_id,nested.invoiceId,nested.payment_id,nested.paymentId);
  const qr = firstValue(nested.qris_image,nested.qr_image,nested.qrImage,nested.qr_url,nested.qr_code);
  if (!id) { const error = new Error('Dipayuk create response is missing an invoice ID.'); error.code = 'DIPAYUK_CREATE_RESPONSE_MISSING_INVOICE_ID'; throw error; }
  if (!qr) { const error = new Error('Dipayuk create response is missing a QR image.'); error.code = 'DIPAYUK_CREATE_RESPONSE_MISSING_QRIS_IMAGE'; throw error; }
  const expiresRaw = firstValue(nested.expires_at,nested.expired_at,nested.expiry_at);
  const parsedExpiry = expiresRaw ? new Date(expiresRaw) : null;
  const expiresAt = parsedExpiry && Number.isFinite(parsedExpiry.getTime())
    ? parsedExpiry.toISOString()
    : new Date(Date.now() + INVOICE_TTL_MS).toISOString();
  return {
    id: String(id),
    qrImage: normalizeDipayukQrImage(qr),
    expiresAt,
    raw: {
      id: String(id),
      ref: String(firstValue(nested.ref,nested.reference,ref)),
      amount: Number(firstValue(nested.amount,amount)),
      status: String(nested.status || 'pending')
    }
  };
}

export async function getDipayukInvoiceStatus(id) {
  if (!id) throw new Error('DIPAYUK_INVOICE_ID_REQUIRED');
  const data = await callDipayuk('status', { id: String(id) });
  const nested = data?.data && typeof data.data === 'object' ? data.data : data;
  const amountRaw = firstValue(nested.amount,nested.total_amount,nested.total);
  const amount = amountRaw === undefined ? null : Number(amountRaw);
  return {
    id: String(firstValue(nested.id,nested.invoice_id,nested.invoiceId,id)),
    ref: firstValue(nested.ref,nested.reference,nested.order_ref) || null,
    status: String(nested.status || nested.payment_status || '').toLowerCase(),
    amount: Number.isSafeInteger(amount) ? amount : null,
    raw: {
      id: String(firstValue(nested.id,nested.invoice_id,nested.invoiceId,id)),
      status: String(nested.status || nested.payment_status || '').toLowerCase(),
      amount: Number.isSafeInteger(amount) ? amount : null
    }
  };
}

export function verifyDipayukSignature(rawBody, suppliedSignature) {
  const key = apiKey();
  if (!Buffer.isBuffer(rawBody) || !rawBody.length || !suppliedSignature) return false;
  const expected = crypto.createHmac('sha256',key).update(rawBody).digest('hex');
  const supplied = String(suppliedSignature).trim().toLowerCase().replace(/^sha256=/,'');
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const expectedBuffer = Buffer.from(expected,'hex');
  const suppliedBuffer = Buffer.from(supplied,'hex');
  return expectedBuffer.length === suppliedBuffer.length && crypto.timingSafeEqual(expectedBuffer,suppliedBuffer);
}

export function sanitizeDipayukWebhook(body) {
  return {
    event: String(body?.event || ''),
    id: String(body?.id || ''),
    ref: String(body?.ref || ''),
    amount: Number(body?.amount),
    total: Number(body?.total),
    fee: Number(body?.fee),
    net: Number(body?.net),
    status: String(body?.status || ''),
    paid_at: body?.paid_at ? String(body.paid_at) : null
  };
}
