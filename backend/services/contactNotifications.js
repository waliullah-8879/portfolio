import nodemailer from 'nodemailer'

function getEmailTransport() {
    const user = process.env.SMTP_USER
    const password = process.env.SMTP_PASS?.replace(/\s/g, '')
    if (!user || !password) return null

    const port = Number(process.env.SMTP_PORT || 465)
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port,
        secure: port === 465,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        auth: { user, pass: password }
    })
}

async function sendEmail({ to, subject, text, replyTo }) {
    const transport = getEmailTransport()
    if (!transport) {
        return { status: 'not_configured', message: 'Email sending is not configured.' }
    }

    try {
        await transport.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to,
            subject,
            text,
            replyTo
        })
        return { status: 'sent' }
    } catch (error) {
        console.error('Contact email delivery failed:', error.code || error.name || 'unknown error')
        return { status: 'failed', message: 'Email delivery failed.' }
    }
}

function getTwilioCredentials() {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN } = process.env
    if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) return null
    return { accountSid: TWILIO_ACCOUNT_SID, authToken: TWILIO_AUTH_TOKEN }
}

async function sendTwilioMessage({ to, from, body, contentSid }) {
    const credentials = getTwilioCredentials()
    if (!credentials || !from) {
        return { status: 'not_configured' }
    }

    const form = new URLSearchParams({ To: to, From: from })
    if (contentSid) {
        form.set('ContentSid', contentSid)
        form.set('ContentVariables', JSON.stringify({ '1': body }))
    } else {
        form.set('Body', body)
    }

    try {
        const response = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(credentials.accountSid)}/Messages.json`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${Buffer.from(`${credentials.accountSid}:${credentials.authToken}`).toString('base64')}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: form,
                signal: AbortSignal.timeout(10000)
            }
        )

        if (!response.ok) {
            const result = await response.json().catch(() => ({}))
            console.error('Twilio message delivery failed:', result.code || response.status)
            return { status: 'failed' }
        }

        return { status: 'sent' }
    } catch (error) {
        console.error('Twilio message request failed:', error.name || 'unknown error')
        return { status: 'failed' }
    }
}

function toWhatsAppAddress(phone) {
    return `whatsapp:${phone}`
}

export async function sendPhoneMessage(phone, body) {
    if (!phone) return { status: 'not_requested' }

    const whatsappFrom = process.env.TWILIO_WHATSAPP_FROM
    const whatsappContentSid = process.env.TWILIO_WHATSAPP_CONTENT_SID
    let whatsapp = { status: 'not_configured' }

    if (whatsappFrom && whatsappContentSid) {
        whatsapp = await sendTwilioMessage({
            to: toWhatsAppAddress(phone),
            from: toWhatsAppAddress(whatsappFrom.replace(/^whatsapp:/, '')),
            body,
            contentSid: whatsappContentSid
        })
        if (whatsapp.status === 'sent') {
            return { status: 'sent', channel: 'whatsapp' }
        }
    }

    const sms = await sendTwilioMessage({
        to: phone,
        from: process.env.TWILIO_SMS_FROM,
        body
    })
    if (sms.status === 'sent') {
        return { status: 'sent', channel: 'sms', whatsapp }
    }

    return {
        status: sms.status === 'not_configured' && whatsapp.status === 'not_configured'
            ? 'not_configured'
            : 'failed',
        whatsapp,
        sms
    }
}

export function normalizeContactPhone(value) {
    if (typeof value !== 'string' || !value.trim()) return null

    const phone = value.trim()
    const digits = phone.replace(/\D/g, '')
    if (phone.startsWith('+')) {
        return /^\+[1-9]\d{7,14}$/.test(`+${digits}`) ? `+${digits}` : null
    }
    if (/^3\d{9}$/.test(digits)) return `+92${digits}`
    if (/^03\d{9}$/.test(digits)) return `+92${digits.slice(1)}`
    return null
}

export async function notifyPortfolioOwner({ firstName, lastName, email, phone, message }) {
    const ownerEmail = process.env.CONTACT_NOTIFICATION_EMAIL
    const ownerPhoneSetting = process.env.CONTACT_NOTIFICATION_PHONE
    const ownerPhone = normalizeContactPhone(ownerPhoneSetting)
    const text = [
        `New portfolio message from ${firstName} ${lastName}.`,
        `Email: ${email}`,
        phone ? `Phone: ${phone}` : '',
        '',
        message
    ].filter(Boolean).join('\n')

    const [emailResult, phoneResult] = await Promise.all([
        ownerEmail
            ? sendEmail({ to: ownerEmail, subject: 'New portfolio contact message', text, replyTo: email })
            : Promise.resolve({ status: 'not_configured', message: 'Owner notification email is not configured.' }),
        ownerPhone
            ? sendPhoneMessage(ownerPhone, text)
            : Promise.resolve({
                status: ownerPhoneSetting ? 'invalid_configuration' : 'not_configured',
                message: ownerPhoneSetting
                    ? 'Owner notification phone must use a valid international or Pakistani mobile format.'
                    : 'Owner notification phone is not configured.'
            })
    ])

    return { email: emailResult, phone: phoneResult }
}

export async function sendContactReply({ toEmail, toPhone, reply, ownerEmail }) {
    const [emailResult, phoneResult] = await Promise.all([
        sendEmail({
            to: toEmail,
            subject: 'Reply to your portfolio message',
            text: reply,
            replyTo: ownerEmail || process.env.CONTACT_NOTIFICATION_EMAIL || process.env.SMTP_USER
        }),
        toPhone
            ? sendPhoneMessage(toPhone, reply)
            : Promise.resolve({ status: 'not_requested' })
    ])

    return { email: emailResult, phone: phoneResult }
}
