import express from 'express'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import multer from 'multer'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { pool, createId, toApiRecord } from '../db.js'
import { authMiddleware } from '../middleware/auth.js'
import {
    normalizeContactPhone,
    notifyPortfolioOwner,
    sendContactReply
} from '../services/contactNotifications.js'

const router = express.Router()

const resources = {
    projects: {
        table: 'projects',
        fields: ['title', 'description', 'technologies', 'category', 'github', 'live', 'image', 'featured'],
        jsonFields: ['technologies', 'category']
    },
    certificates: {
        table: 'certificates',
        fields: ['name', 'title', 'issuer', 'date', 'image', 'pdf', 'badgeLink', 'link'],
        jsonFields: []
    },
    internships: {
        table: 'internships',
        fields: ['company', 'role', 'startDate', 'endDate', 'description', 'image'],
        jsonFields: []
    },
    skills: {
        table: 'skills',
        fields: ['name', 'icon', 'category', 'level', 'technologies', 'items'],
        jsonFields: ['technologies', 'items']
    },
    languages: {
        table: 'languages',
        fields: ['name', 'proficiency', 'level'],
        jsonFields: []
    }
}

const overviewFields = [
    'name', 'title', 'bio', 'tagline', 'heroTitle', 'heroSubtitle', 'aboutMeText',
    'aboutMe1', 'aboutMe2', 'email', 'phone', 'location', 'resumeUrl', 'cvUrl',
    'profileImage', 'toolsUsed', 'socialLinks'
]
const overviewJsonFields = ['toolsUsed', 'socialLinks']
const mediaBucket = 'portfolio-media'
const maxProfileImageBytes = 5 * 1024 * 1024
const maxCvBytes = 20 * 1024 * 1024
const imageExtensions = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
}
const imageSignatures = {
    'image/jpeg': buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
    'image/png': buffer => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': buffer => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
}
const mediaUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxCvBytes, files: 1 }
})
let mediaStorageClient

function logAndRespond(res, error, status = 500) {
    console.error(error)
    const databaseInputError = error.code?.startsWith('22') || error.code?.startsWith('23')
    const responseStatus = status === 500 && databaseInputError ? 400 : status
    res.status(responseStatus).json({ message: responseStatus === 500 ? 'Server error' : 'Invalid data' })
}

function normalizeValue(field, value, jsonFields) {
    return jsonFields.includes(field) ? JSON.stringify(value ?? (field === 'socialLinks' ? {} : [])) : value
}

function receiveMediaUpload(req, res, next) {
    mediaUpload.single('file')(req, res, error => {
        if (!error) return next()
        if (error instanceof multer.MulterError) {
            const tooLarge = error.code === 'LIMIT_FILE_SIZE'
            return res.status(tooLarge ? 413 : 400).json({
                message: tooLarge ? 'Files must be 20 MB or smaller.' : 'Invalid upload.'
            })
        }
        console.error('Media upload parsing failed:', error)
        return res.status(400).json({ message: 'Could not process the uploaded file.' })
    })
}

function getMediaStorageClient() {
    const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3, AWS_REGION } = process.env
    if (!AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !AWS_ENDPOINT_URL_S3 || !AWS_REGION) {
        return null
    }

    if (!mediaStorageClient) {
        mediaStorageClient = new S3Client({
            region: AWS_REGION,
            endpoint: AWS_ENDPOINT_URL_S3,
            credentials: {
                accessKeyId: AWS_ACCESS_KEY_ID,
                secretAccessKey: AWS_SECRET_ACCESS_KEY
            },
            forcePathStyle: true
        })
    }
    return mediaStorageClient
}

function hasExpectedFileSignature(file, kind) {
    if (kind === 'cv') return file.buffer.subarray(0, 5).toString('ascii') === '%PDF-'
    return imageSignatures[file.mimetype]?.(file.buffer) || false
}

function insertStatement(table, fields, jsonFields) {
    const columns = ['id', ...fields].map(field => `"${field}"`).join(', ')
    const placeholders = ['$1', ...fields.map((field, index) =>
        jsonFields.includes(field) ? `$${index + 2}::jsonb` : `$${index + 2}`
    )].join(', ')
    return `INSERT INTO "${table}" (${columns}) VALUES (${placeholders}) RETURNING *`
}

function updateStatement(table, fields, jsonFields) {
    const assignments = fields.map((field, index) =>
        `"${field}" = $${index + 2}${jsonFields.includes(field) ? '::jsonb' : ''}`
    ).join(', ')
    return `UPDATE "${table}" SET ${assignments} WHERE id = $1 RETURNING *`
}

async function getResource(res, resource) {
    try {
        const { rows } = await pool.query(`SELECT * FROM "${resource.table}" ORDER BY "createdAt" DESC`)
        res.json(rows.map(toApiRecord))
    } catch (error) {
        logAndRespond(res, error)
    }
}

async function createResource(req, res, resource) {
    const enforceFeatured = resource === resources.projects && req.body.featured === true
    let client = pool
    let transactionStarted = false
    try {
        if (enforceFeatured) {
            client = await pool.connect()
            await client.query('BEGIN')
            transactionStarted = true
            await client.query('UPDATE projects SET featured = FALSE WHERE featured = TRUE')
        }
        const fields = resource.fields.filter(field => req.body[field] !== undefined)
        const values = [createId(), ...fields.map(field => normalizeValue(field, req.body[field], resource.jsonFields))]
        const { rows } = await client.query(insertStatement(resource.table, fields, resource.jsonFields), values)
        if (transactionStarted) await client.query('COMMIT')
        res.status(201).json(toApiRecord(rows[0]))
    } catch (error) {
        if (transactionStarted) await client.query('ROLLBACK')
        logAndRespond(res, error)
    } finally {
        if (client !== pool) client.release()
    }
}

async function updateResource(req, res, resource) {
    const enforceFeatured = resource === resources.projects && req.body.featured === true
    let client = pool
    let transactionStarted = false
    try {
        if (enforceFeatured) {
            client = await pool.connect()
            await client.query('BEGIN')
            transactionStarted = true
            await client.query('UPDATE projects SET featured = FALSE WHERE featured = TRUE AND id <> $1', [req.params.id])
        }
        const fields = resource.fields.filter(field => req.body[field] !== undefined)
        if (fields.length === 0) {
            const existing = await pool.query(`SELECT * FROM "${resource.table}" WHERE id = $1`, [req.params.id])
            if (!existing.rows[0]) return res.status(404).json({ message: 'Record not found' })
            return res.json(toApiRecord(existing.rows[0]))
        }

        const values = [req.params.id, ...fields.map(field => normalizeValue(field, req.body[field], resource.jsonFields))]
        const { rows } = await client.query(updateStatement(resource.table, fields, resource.jsonFields), values)
        if (!rows[0]) {
            if (transactionStarted) {
                await client.query('ROLLBACK')
                transactionStarted = false
            }
            return res.status(404).json({ message: 'Record not found' })
        }
        if (transactionStarted) await client.query('COMMIT')
        res.json(toApiRecord(rows[0]))
    } catch (error) {
        if (transactionStarted) await client.query('ROLLBACK')
        logAndRespond(res, error)
    } finally {
        if (client !== pool) client.release()
    }
}

async function deleteResource(req, res, resource) {
    try {
        const result = await pool.query(`DELETE FROM "${resource.table}" WHERE id = $1`, [req.params.id])
        if (!result.rowCount) return res.status(404).json({ message: 'Record not found' })
        res.json({ message: 'Deleted' })
    } catch (error) {
        logAndRespond(res, error)
    }
}

for (const [path, resource] of Object.entries(resources)) {
    router.get(`/${path}`, (req, res) => getResource(res, resource))
    router.post(`/${path}`, authMiddleware, (req, res) => createResource(req, res, resource))
    router.put(`/${path}/:id`, authMiddleware, (req, res) => updateResource(req, res, resource))
    router.delete(`/${path}/:id`, authMiddleware, (req, res) => deleteResource(req, res, resource))
}

router.post('/upload/:kind', authMiddleware, receiveMediaUpload, async (req, res) => {
    const { kind } = req.params
    const file = req.file
    if (!['profile-image', 'cv'].includes(kind)) {
        return res.status(400).json({ message: 'Upload type must be profile-image or cv.' })
    }
    if (!file) return res.status(400).json({ message: 'Choose a file to upload.' })

    const extension = kind === 'profile-image'
        ? imageExtensions[file.mimetype]
        : file.mimetype === 'application/pdf' ? 'pdf' : null
    const maxSize = kind === 'profile-image' ? maxProfileImageBytes : maxCvBytes
    if (!extension || file.size > maxSize || !hasExpectedFileSignature(file, kind)) {
        const message = file.size > maxSize
            ? kind === 'profile-image' ? 'Profile images must be 5 MB or smaller.' : 'CV files must be 20 MB or smaller.'
            : kind === 'profile-image'
                ? 'Upload a valid JPEG, PNG, or WebP image.'
                : 'Upload a valid PDF file.'
        return res.status(file.size > maxSize ? 413 : 400).json({ message })
    }

    const client = getMediaStorageClient()
    if (!client) {
        return res.status(503).json({ message: 'File uploads are not configured on this backend.' })
    }

    const key = `${kind}/${createId()}.${extension}`
    try {
        await client.send(new PutObjectCommand({
            Bucket: mediaBucket,
            Key: key,
            Body: file.buffer,
            ContentType: file.mimetype,
            CacheControl: 'public, max-age=31536000, immutable'
        }))
        const endpoint = process.env.AWS_ENDPOINT_URL_S3.replace(/\/+$/, '')
        res.status(201).json({ url: `${endpoint}/${mediaBucket}/${key}` })
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.get('/overview', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM overview WHERE id = 1')
        res.json(toApiRecord(rows[0]))
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.put('/overview', authMiddleware, async (req, res) => {
    try {
        const fields = overviewFields.filter(field => req.body[field] !== undefined)
        if (fields.length === 0) {
            const { rows } = await pool.query('SELECT * FROM overview WHERE id = 1')
            return res.json(toApiRecord(rows[0]))
        }

        const values = fields.map(field => normalizeValue(field, req.body[field], overviewJsonFields))
        const columns = fields.map(field => `"${field}"`).join(', ')
        const placeholders = fields.map((field, index) =>
            `$${index + 1}${overviewJsonFields.includes(field) ? '::jsonb' : ''}`
        ).join(', ')
        const updates = fields.map((field, index) =>
            `"${field}" = EXCLUDED."${field}"`
        ).join(', ')
        const query = `
            INSERT INTO overview (id, ${columns}) VALUES (1, ${placeholders})
            ON CONFLICT (id) DO UPDATE SET ${updates}
            RETURNING *
        `
        const { rows } = await pool.query(query, values)
        res.json(toApiRecord(rows[0]))
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.post('/contact', async (req, res) => {
    const { firstName, lastName, email, phone = '', phoneConsent = false, message } = req.body || {}
    const clean = value => typeof value === 'string' ? value.trim() : ''
    const values = [firstName, lastName, email, phone, message].map(clean)
    const [safeFirstName, safeLastName, safeEmail, submittedPhone, safeMessage] = values
    const safePhone = normalizeContactPhone(submittedPhone)

    if (!safeFirstName || !safeLastName || !safeEmail || !safeMessage) {
        return res.status(400).json({ message: 'Please complete all required fields.' })
    }
    if (safeFirstName.length > 100 || safeLastName.length > 100 || safeEmail.length > 254 || submittedPhone.length > 40 || safeMessage.length > 5000) {
        return res.status(400).json({ message: 'One or more fields exceed the allowed length.' })
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || safeMessage.length < 10) {
        return res.status(400).json({ message: 'Enter a valid email address and a message of at least 10 characters.' })
    }
    if (typeof phoneConsent !== 'boolean') {
        return res.status(400).json({ message: 'Phone reply consent must be selected explicitly.' })
    }
    if (submittedPhone && !safePhone) {
        return res.status(400).json({ message: 'Enter a valid phone number with country code, or a 10-digit Pakistani mobile number.' })
    }
    if (phoneConsent && !safePhone) {
        return res.status(400).json({ message: 'Enter a phone number before agreeing to receive phone replies.' })
    }

    try {
        await pool.query(
            `INSERT INTO contact_messages (id, first_name, last_name, email, phone, phone_consent, message)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [createId(), safeFirstName, safeLastName, safeEmail, safePhone, phoneConsent === true, safeMessage]
        )
        const notifications = await notifyPortfolioOwner({
            firstName: safeFirstName,
            lastName: safeLastName,
            email: safeEmail,
            phone: safePhone,
            message: safeMessage
        })
        if (notifications.email.status !== 'sent' || notifications.phone.status === 'failed') {
            console.warn('Contact message saved, but one or more owner notifications were not delivered.')
        }
        res.status(201).json({
            message: 'Your message was saved to the portfolio inbox.',
            notifications
        })
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.get('/contact-messages', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT id AS "_id", first_name AS "firstName", last_name AS "lastName",
                   email, phone, phone_consent AS "phoneConsent", message, "createdAt", "readAt"
            FROM contact_messages
            ORDER BY "createdAt" DESC
        `)
        res.json(rows)
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.patch('/contact-messages/:id/read', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `UPDATE contact_messages SET "readAt" = COALESCE("readAt", NOW())
             WHERE id = $1
             RETURNING id AS "_id", first_name AS "firstName", last_name AS "lastName",
                       email, phone, phone_consent AS "phoneConsent", message, "createdAt", "readAt"`,
            [req.params.id]
        )
        if (!rows[0]) return res.status(404).json({ message: 'Message not found' })
        res.json(rows[0])
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.post('/contact-messages/:id/reply', authMiddleware, async (req, res) => {
    const reply = typeof req.body?.reply === 'string' ? req.body.reply.trim() : ''
    if (!reply || reply.length > 5000) {
        return res.status(400).json({ message: 'Write a reply of 1 to 5,000 characters.' })
    }

    try {
        const { rows } = await pool.query(
            `SELECT first_name, email, phone, phone_consent
             FROM contact_messages
             WHERE id = $1`,
            [req.params.id]
        )
        const message = rows[0]
        if (!message) return res.status(404).json({ message: 'Contact message not found.' })

        const channels = await sendContactReply({
            toEmail: message.email,
            toPhone: message.phone_consent ? message.phone : null,
            reply,
            ownerEmail: process.env.CONTACT_NOTIFICATION_EMAIL
        })
        const phoneRequired = message.phone_consent && Boolean(message.phone)
        const complete = channels.email.status === 'sent' &&
            (!phoneRequired || channels.phone.status === 'sent')
        res.status(complete ? 200 : 502).json({
            message: complete
                ? 'Reply sent by email and the customer’s opted-in phone channel.'
                : 'The reply was not delivered on every requested channel. Check channel status and service configuration.',
            complete,
            channels
        })
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.delete('/contact-messages/:id', authMiddleware, async (req, res) => {
    try {
        const result = await pool.query('DELETE FROM contact_messages WHERE id = $1', [req.params.id])
        if (!result.rowCount) return res.status(404).json({ message: 'Message not found' })
        res.json({ message: 'Message deleted' })
    } catch (error) {
        logAndRespond(res, error)
    }
})

router.post(['/login', '/admin/login'], async (req, res) => {
    try {
        const { username, password } = req.body
        const { rows } = await pool.query(
            'SELECT id, username, password_hash, role FROM users WHERE username = $1',
            [username]
        )
        const user = rows[0]
        if (!user || !(await bcrypt.compare(password || '', user.password_hash))) {
            return res.status(401).json({ message: 'Invalid credentials' })
        }
        const token = jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' })
        res.json({ token })
    } catch (error) {
        logAndRespond(res, error)
    }
})

export default router
