import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { isDarajaSandboxSuccess } from './daraja-sandbox-response.mjs';

const require = createRequire(import.meta.url);
const stage = 'https://staging.property-insiders.co.ke';
const provider = 'https://sandbox.safaricom.co.ke';
const liveShortcode = '4077521';
const {
  CORS_ORIGIN,
  DARAJA_SANDBOX_ENABLED,
  DARAJA_SANDBOX_SHORTCODE: shortcode,
  DARAJA_SANDBOX_CALLBACK_TOKEN: callbackToken,
  DARAJA_SANDBOX_CONSUMER_KEY: consumerKey,
  DARAJA_SANDBOX_CONSUMER_SECRET: consumerSecret,
  DARAJA_SANDBOX_TEST_MSISDN: testMsisdn,
} = process.env;

class SmokeError extends Error {}

async function send(url, init) {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

function json(data, headers = {}) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  };
}

async function providerPost(label, path, accessToken, data) {
  const { response, body } = await send(
    provider + path,
    json(data, { Authorization: 'Bearer ' + accessToken }),
  );
  if (!isDarajaSandboxSuccess(response, body)) {
    const providerCode = String(body?.errorCode ?? body?.ResponseCode ?? '');
    const code = /^[\w.-]{1,40}$/.test(providerCode)
      ? ', code ' + providerCode
      : '';
    throw new SmokeError(
      label + ' was rejected by Daraja (HTTP ' + response.status + code + ')',
    );
  }
}

async function directSmoke(prisma, callback) {
  const suffix = randomBytes(8).toString('hex').toUpperCase();
  const transactionCode = 'UAT' + suffix;
  const accountReference = 'PI-C2B-SMOKE-' + suffix;
  const nairobiTime = new Date(Date.now() + 3 * 3600_000)
    .toISOString()
    .slice(0, 19)
    .replace(/\D/g, '');
  const payment = {
    TransactionType: 'Pay Bill',
    BusinessShortCode: shortcode,
    TransID: transactionCode,
    TransTime: nairobiTime,
    TransAmount: '17.00',
    BillRefNumber: accountReference,
  };
  const where = { shortcode, transactionCode };
  const { response: rejected, body: rejection } = await send(
    callback + '/validation',
    json({
      ...payment,
      BusinessShortCode: shortcode === '999999' ? '999998' : '999999',
    }),
  );
  if (!rejected.ok || rejection?.ResultCode !== 'C2B00015') {
    throw new SmokeError(
      'Staging validation did not reject the unconfigured shortcode',
    );
  }
  if (await prisma.darajaSandboxReceipt.count({ where: { transactionCode } })) {
    throw new SmokeError('Rejected validation produced a sandbox receipt');
  }
  const { response: validated, body: validation } = await send(
    callback + '/validation',
    json(payment),
  );
  if (!validated.ok || validation?.ResultCode !== '0') {
    throw new SmokeError(
      'Staging validation did not accept the sandbox shortcode',
    );
  }
  if (await prisma.darajaSandboxReceipt.count({ where: { transactionCode } })) {
    throw new SmokeError('Validation produced a sandbox receipt');
  }

  const results = await Promise.allSettled(
    [payment, payment].map((payload) =>
      send(callback + '/confirmation', json(payload)),
    ),
  );
  if (
    results.some(
      (result) =>
        result.status !== 'fulfilled' ||
        !result.value.response.ok ||
        result.value.body?.ResultCode !== '0',
    )
  ) {
    throw new SmokeError(
      'Staging did not acknowledge both synthetic confirmations',
    );
  }
  const [receipts, captures] = await Promise.all([
    prisma.darajaSandboxReceipt.findMany({
      where,
      select: { amountMinor: true, accountReference: true, conflictAt: true },
      take: 2,
    }),
    prisma.externalPaymentTransaction.count({
      where: { normalizedCode: transactionCode },
    }),
  ]);
  if (
    receipts.length !== 1 ||
    receipts[0].amountMinor !== 1700n ||
    receipts[0].accountReference !== accountReference ||
    receipts[0].conflictAt ||
    captures !== 0
  ) {
    throw new SmokeError(
      'Expected one matching sandbox receipt and no payment capture',
    );
  }
  console.log('PROPERTY INSIDERS C2B STAGING VERIFIED ' + transactionCode);
}

async function smoke() {
  const args = process.argv.slice(2);
  const direct = args.length === 1 && args[0] === '--direct';
  if (args.length && !direct) {
    throw new SmokeError('Usage: daraja-sandbox-smoke.mjs [--direct]');
  }
  if (
    CORS_ORIGIN !== stage ||
    DARAJA_SANDBOX_ENABLED !== 'true' ||
    !/^\d{5,10}$/.test(shortcode ?? '') ||
    shortcode === liveShortcode ||
    !/^[a-f0-9]{64}$/.test(callbackToken ?? '')
  ) {
    throw new SmokeError(
      'Configure the staging callback with a sandbox shortcode and token',
    );
  }
  if (
    !direct &&
    (!consumerKey || !consumerSecret || !/^254\d{9}$/.test(testMsisdn ?? ''))
  ) {
    throw new SmokeError(
      'Configure Daraja sandbox credentials and a simulator MSISDN first',
    );
  }

  const { prisma } = require('../dist/lib/prisma.js');
  try {
    await prisma.darajaSandboxReceipt.count({ where: { shortcode } });
    const callback = stage + '/v1/api/webhooks/c2b/' + callbackToken;
    if (direct) {
      await directSmoke(prisma, callback);
      return;
    }
    const { response: ready, body: validation } = await send(
      callback + '/validation',
      json({ BusinessShortCode: shortcode }),
    );
    if (!ready.ok || String(validation?.ResultCode) !== '0') {
      throw new SmokeError(
        'The deployed staging validation URL did not accept the sandbox shortcode',
      );
    }
    const credentials = Buffer.from(
      consumerKey + ':' + consumerSecret,
    ).toString('base64');
    const { response: oauth, body: token } = await send(
      provider + '/oauth/v1/generate?grant_type=client_credentials',
      {
        headers: { Authorization: 'Basic ' + credentials },
      },
    );
    if (
      !oauth.ok ||
      typeof token?.access_token !== 'string' ||
      !token.access_token
    ) {
      throw new SmokeError(
        'Daraja sandbox OAuth failed (HTTP ' + oauth.status + ')',
      );
    }

    await providerPost(
      'Callback registration',
      '/mpesa/c2b/v2/registerurl',
      token.access_token,
      {
        ShortCode: Number(shortcode),
        ResponseType: 'Cancelled',
        ConfirmationURL: callback + '/confirmation',
        ValidationURL: callback + '/validation',
      },
    );
    const accountReference =
      'PI' + randomBytes(8).toString('hex').toUpperCase();
    await providerPost(
      'Simulation',
      '/mpesa/c2b/v2/simulate',
      token.access_token,
      {
        ShortCode: Number(shortcode),
        CommandID: 'CustomerPayBillOnline',
        Amount: 17,
        Msisdn: Number(testMsisdn),
        BillRefNumber: accountReference,
      },
    );
    console.log('Daraja sandbox accepted simulation for ' + accountReference);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const receipts = await prisma.darajaSandboxReceipt.findMany({
        where: { shortcode, accountReference },
        select: { transactionCode: true, amountMinor: true, conflictAt: true },
        take: 2,
      });
      if (
        receipts.length > 1 ||
        receipts.some((row) => row.amountMinor !== 1700n || row.conflictAt)
      ) {
        throw new SmokeError(
          'The callback did not match the expected single sandbox payment',
        );
      }
      if (receipts.length === 1) {
        console.log(
          'DARAJA SANDBOX CALLBACK RECEIVED ' +
            receipts[0].transactionCode +
            ' KES 17.00 ' +
            accountReference,
        );
        return;
      }
      await delay(2000);
    }
    throw new SmokeError(
      'Daraja accepted the simulation, but no confirmation arrived within 60 seconds',
    );
  } finally {
    await prisma.$disconnect();
  }
}

smoke().catch((error) => {
  console.error(
    error instanceof SmokeError
      ? error.message
      : 'Daraja sandbox smoke test failed to reach staging, Daraja, or the staging database',
  );
  process.exitCode = 1;
});
