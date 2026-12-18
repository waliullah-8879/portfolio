import dotenv from 'dotenv'
import pg from 'pg'
import { createId, initializeDatabase } from './db.js'

dotenv.config()

const { Pool } = pg
const legacyApiUrl = process.env.LEGACY_API_URL?.replace(/\/+$/, '')
const databaseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL

if (!legacyApiUrl) {
    throw new Error('Set LEGACY_API_URL to the old portfolio API base before running this migration.')
}
if (!databaseUrl) {
    throw new Error('DATABASE_URL_UNPOOLED or DATABASE_URL is required.')
}

const resources = [
    {
        path: 'projects',
        table: 'projects',
        fields: ['title', 'description', 'technologies', 'category', 'github', 'live', 'image', 'featured', 'createdAt'],
        jsonFields: ['technologies', 'category'],
        arrayFields: ['technologies', 'category'],
    },
    {
        path: 'certificates',
        table: 'certificates',
        fields: ['name', 'title', 'issuer', 'date', 'image', 'pdf', 'badgeLink', 'link', 'createdAt'],
        jsonFields: [],
        arrayFields: [],
    },
    {
        path: 'internships',
        table: 'internships',
        fields: ['company', 'role', 'startDate', 'endDate', 'description', 'image', 'createdAt'],
        jsonFields: [],
        arrayFields: [],
    },
    {
        path: 'skills',
        table: 'skills',
        fields: ['name', 'icon', 'category', 'level', 'technologies', 'items', 'createdAt'],
        jsonFields: ['technologies', 'items'],
        arrayFields: ['technologies', 'items'],
    },
]

function normalizeArray(value) {
    if (Array.isArray(value)) return value
    if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean)
    return []
}

function insertStatement(table, fields, jsonFields) {
    const columns = ['id', ...fields].map(field => `"${field}"`).join(', ')
    const placeholders = ['$1', ...fields.map((field, index) =>
        jsonFields.includes(field) ? `$${index + 2}::jsonb` : `$${index + 2}`
    )].join(', ')
    return `INSERT INTO "${table}" (${columns}) VALUES (${placeholders}) ON CONFLICT (id) DO NOTHING`
}

const pool = new Pool({ connectionString: databaseUrl })

async function migrate() {
    await initializeDatabase()
    const client = await pool.connect()
    const totals = {}

    try {
        await client.query('BEGIN')

        for (const resource of resources) {
            const response = await fetch(`${legacyApiUrl}/${resource.path}`)
            if (!response.ok) {
                throw new Error(`Could not fetch ${resource.path} from the legacy API (HTTP ${response.status}).`)
            }

            const records = await response.json()
            if (!Array.isArray(records)) {
                throw new Error(`Legacy ${resource.path} response was not a record list.`)
            }

            let inserted = 0
            for (const record of records) {
                const id = typeof record._id === 'string' ? record._id : createId()
                const fields = resource.fields.filter(field => record[field] !== undefined)
                const values = [id, ...fields.map(field => {
                    let value = record[field]
                    if (resource.arrayFields.includes(field)) value = normalizeArray(value)
                    if (resource.jsonFields.includes(field)) return JSON.stringify(value)
                    if (field === 'createdAt' && value && Number.isNaN(Date.parse(value))) return null
                    return value
                })]
                const result = await client.query(
                    insertStatement(resource.table, fields, resource.jsonFields),
                    values
                )
                inserted += result.rowCount
            }
            totals[resource.table] = { fetched: records.length, inserted }
        }

        const overviewResponse = await fetch(`${legacyApiUrl}/overview`)
        if (!overviewResponse.ok) {
            throw new Error(`Could not fetch overview from the legacy API (HTTP ${overviewResponse.status}).`)
        }
        const overview = await overviewResponse.json()
        if (overview && typeof overview === 'object' && !Array.isArray(overview)) {
            const fields = [
                'name', 'title', 'bio', 'tagline', 'heroTitle', 'heroSubtitle', 'aboutMeText',
                'aboutMe1', 'aboutMe2', 'email', 'phone', 'location', 'resumeUrl', 'cvUrl', 'profileImage',
                'toolsUsed', 'socialLinks',
            ].filter(field => overview[field] !== undefined)
            const jsonFields = ['toolsUsed', 'socialLinks']
            const columns = ['id', ...fields].map(field => `"${field}"`).join(', ')
            const placeholders = fields.map((field, index) =>
                `$${index + 1}${jsonFields.includes(field) ? '::jsonb' : ''}`
            ).join(', ')
            const values = fields.map(field =>
                jsonFields.includes(field) ? JSON.stringify(overview[field]) : overview[field]
            )
            const result = await client.query(
                `INSERT INTO overview (${columns}) VALUES (1, ${placeholders})
                 ON CONFLICT (id) DO NOTHING`,
                values
            )
            totals.overview = { fetched: 1, inserted: result.rowCount }
        } else {
            totals.overview = { fetched: 0, inserted: 0 }
        }

        await client.query('COMMIT')
        for (const [resource, count] of Object.entries(totals)) {
            console.log(`${resource}: fetched ${count.fetched}, imported ${count.inserted}`)
        }
        console.log('Legacy portfolio data imported without replacing existing Neon records.')
    } catch (error) {
        await client.query('ROLLBACK')
        throw error
    } finally {
        client.release()
    }
}

migrate()
    .catch(error => {
        console.error('Legacy portfolio migration failed:', error.message)
        process.exitCode = 1
    })
    .finally(() => pool.end())
