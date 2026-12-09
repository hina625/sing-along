import { NextResponse } from 'next/server';
import { publicPaymentConfig } from '@/lib/cardPayment';

/**
 * GET /api/v1/payment/config
 * Public values the website (Accept.js) and the app need to turn a card into a
 * one-time token at Authorize.Net, so card numbers never reach our server:
 * { apiLoginId, clientKey, environment, acceptJsUrl, apiUrl, dataDescriptor }.
 * The API login id and the public client key are designed to be public; the
 * transaction key never leaves the server.
 */
export async function GET() {
    const config = publicPaymentConfig();
    if (!config.apiLoginId || !config.clientKey) {
        return NextResponse.json({ success: false, message: 'Card payments are not available right now.' }, { status: 503 });
    }
    return NextResponse.json({ success: true, ...config }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
