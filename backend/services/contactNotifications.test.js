import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
    normalizeContactPhone,
    notifyPortfolioOwner,
    sendContactReply,
    sendPhoneMessage
} from './contactNotifications.js'

const providerVariables = [
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'CONTACT_NOTIFICATION_EMAIL',
    'CONTACT_NOTIFICATION_PHONE',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_SMS_FROM',
    'TWILIO_WHATSAPP_FROM',
    'TWILIO_WHATSAPP_CONTENT_SID'
]
const originalEnvironment = new Map()

before(() => {
    for (const key of providerVariables) {
        originalEnvironment.set(key, process.env[key])
        delete process.env[key]
    }
})

after(() => {
    for (const key of providerVariables) {
        if (originalEnvironment.get(key) === undefined) {
            delete process.env[key]
        } else {
            process.env[key] = originalEnvironment.get(key)
        }
    }
})

test('normalizes Pakistani local numbers and international E.164 numbers', () => {
    assert.equal(normalizeContactPhone('3001234567'), '+923001234567')
    assert.equal(normalizeContactPhone('03001234567'), '+923001234567')
    assert.equal(normalizeContactPhone('+1 202 555 0100'), '+12025550100')
    assert.equal(normalizeContactPhone('invalid'), null)
})

test('reports unavailable providers instead of pretending notifications were sent', async () => {
    const notifications = await notifyPortfolioOwner({
        firstName: 'Test',
        lastName: 'User',
        email: 'test@example.com',
        phone: '+923001234567',
        message: 'A test contact message.'
    })
    assert.equal(notifications.email.status, 'not_configured')
    assert.equal(notifications.phone.status, 'not_configured')

    const reply = await sendContactReply({
        toEmail: 'test@example.com',
        toPhone: null,
        reply: 'A test reply.',
        ownerEmail: ''
    })
    assert.equal(reply.email.status, 'not_configured')
    assert.equal(reply.phone.status, 'not_requested')
})

test('falls back to SMS when Twilio rejects the WhatsApp template send', async () => {
    const twilioVariables = [
        'TWILIO_ACCOUNT_SID',
        'TWILIO_AUTH_TOKEN',
        'TWILIO_SMS_FROM',
        'TWILIO_WHATSAPP_FROM',
        'TWILIO_WHATSAPP_CONTENT_SID'
    ]
    const originalValues = new Map(twilioVariables.map(key => [key, process.env[key]]))
    const originalFetch = globalThis.fetch
    const requests = []

    Object.assign(process.env, {
        TWILIO_ACCOUNT_SID: 'AC-test',
        TWILIO_AUTH_TOKEN: 'test-token',
        TWILIO_SMS_FROM: '+15551234567',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+15551234568',
        TWILIO_WHATSAPP_CONTENT_SID: 'HX-test'
    })
    globalThis.fetch = async (url, options) => {
        requests.push({ url, form: new URLSearchParams(options.body) })
        return requests.length === 1
            ? { ok: false, status: 400, json: async () => ({ code: 63016 }) }
            : { ok: true, status: 201 }
    }

    try {
        const result = await sendPhoneMessage('+923001234567', 'Thanks for contacting me.')
        assert.equal(result.status, 'sent')
        assert.equal(result.channel, 'sms')
        assert.equal(requests.length, 2)
        assert.equal(requests[0].form.get('To'), 'whatsapp:+923001234567')
        assert.equal(requests[0].form.get('ContentSid'), 'HX-test')
        assert.equal(requests[1].form.get('To'), '+923001234567')
        assert.equal(requests[1].form.get('Body'), 'Thanks for contacting me.')
    } finally {
        globalThis.fetch = originalFetch
        for (const key of twilioVariables) {
            if (originalValues.get(key) === undefined) delete process.env[key]
            else process.env[key] = originalValues.get(key)
        }
    }
})
