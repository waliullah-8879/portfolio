import bcrypt from 'bcryptjs'
import { pool, createId, initializeDatabase } from './db.js'

async function createAdmin() {
    const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } = process.env
    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required.')
    }
    if (!username || !password) {
        throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD before creating the admin user.')
    }

    await initializeDatabase()
    const passwordHash = await bcrypt.hash(password, 10)
    await pool.query(
        'INSERT INTO users (id, username, password_hash) VALUES ($1, $2, $3)',
        [createId(), username, passwordHash]
    )
    console.log(`Admin user "${username}" created.`)
}

createAdmin()
    .catch(error => {
        console.error('Unable to create admin user:', error.message)
        process.exitCode = 1
    })
    .finally(() => pool.end())
